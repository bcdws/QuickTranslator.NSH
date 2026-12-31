// 本地 OCR：PaddleOCR PP-OCRv5 mobile（检测 DBNet + 识别 SVTR/CTC，RapidOCR 转好的 ONNX 模型）在 ONNX Runtime CPU 上跑。
// 模型和运行库在 exe 旁边的 ocr\ 目录：onnxruntime.dll、VC++ 运行库、det.onnx、rec.onnx、dict.txt（主程序写入，见 src/shotProc.ts）。
// 中英日混排都认，一次识别几十到几百毫秒；模型第一次用时加载，空闲 3 分钟后卸载（常驻托盘程序不一直占着内存）。
//
// 流程照 PaddleOCR 的推理脚本：
//   检测：图片缩放到 32 的倍数，按 ImageNet 均值方差归一化（BGR 顺序），输出每个像素是文字的概率；
//         概率 > 0.3 的连通区域取外接矩形，区域平均概率 < 0.6 的丢掉，按 DB 的 unclip（面积 × 1.5 / 周长）向外扩。
//   识别：每个框裁出来缩放到高 48，按宽高比分批（同批右侧补 0），(x/255 - 0.5)/0.5 归一化；
//         输出每一列的字符概率，CTC 贪心解码（去空白、去连续重复），字典最后一个是空格。
// 截图里的文字基本是横排的，检测框用轴对齐矩形，不做方向分类和透视矫正。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace QuickTranslator.Shot
{
    internal static class Ocr
    {
        private static Ort.Session _det, _rec;
        private static string[] _dict;
        private static readonly object EngineLock = new object();
        private static System.Threading.Timer _unloadTimer;
        private const int IdleUnloadMs = 3 * 60 * 1000;

        private const float DetThreshold = 0.3f;     // 像素是文字的概率阈值
        private const float BoxThreshold = 0.6f;     // 区域平均概率阈值
        private const float UnclipRatio = 1.6f;      // 框向外扩的比例
        private const float TextScoreThreshold = 0.5f;
        private const int RecHeight = 48;
        private const int RecBatchMax = 24;       // 一批最多几张
        private const int RecBatchWidth = 1600;   // 一批的总宽度（张数 × 最宽的那张）
        private const int RecMaxWidth = 4800;     // 单张最宽（高 48 时宽高比 100）
        private const float DetUpscale = 2f;         // 检测时放大的倍数
        private const int DetMaxSide = 2560;         // 检测图长边上限（整屏截图会缩到这个以内）
        private const int DetMinSide = 96;           // 太小的截图放大，检测更稳

        public static string ModelDir
        {
            get { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ocr"); }
        }

        /// <summary>截图界面打开时预加载模型，框选完马上就能识别</summary>
        public static void Prewarm()
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try { lock (EngineLock) { EnsureLoaded(); } }
                catch (Exception e) { Program.EmitError("ocr-prewarm", e); }
            });
        }

        private static void EnsureLoaded()
        {
            if (_unloadTimer == null) _unloadTimer = new System.Threading.Timer(_ => Unload(), null, Timeout.Infinite, Timeout.Infinite);
            _unloadTimer.Change(IdleUnloadMs, Timeout.Infinite);
            if (_det != null) return;
            var dir = ModelDir;
            foreach (var f in new[] { "det.onnx", "rec.onnx", "dict.txt" })
                if (!File.Exists(Path.Combine(dir, f))) throw new OrtException("ocr-model-missing");
            Ort.Init(dir);
            int threads = Math.Max(1, Math.Min(6, Environment.ProcessorCount / 2)); // 再多也不更快（实测）
            var lines = new List<string>(File.ReadAllLines(Path.Combine(dir, "dict.txt"), Encoding.UTF8));
            lines.Add(" "); // use_space_char：字典最后补一个空格
            _dict = lines.ToArray();
            _det = new Ort.Session(Path.Combine(dir, "det.onnx"), threads);
            _rec = new Ort.Session(Path.Combine(dir, "rec.onnx"), threads);
        }

        private static void Unload()
        {
            lock (EngineLock)
            {
                if (_det != null) { _det.Dispose(); _det = null; }
                if (_rec != null) { _rec.Dispose(); _rec = null; }
                _dict = null;
            }
            GC.Collect();
        }

        /// <summary>识别图片里的文字，按段落整理：同一行的片段连起来，同一段的行连起来，段落之间换行</summary>
        public static string Recognize(Bitmap source)
        {
            lock (EngineLock)
            {
                EnsureLoaded();
                var pieces = new List<Piece>();
                foreach (var part in Split(source))
                    using (var crop = part.Height == source.Height ? null : source.Clone(part, source.PixelFormat))
                    using (var bgr = Bgr.From(crop ?? source))
                        foreach (var piece in RecognizeBoxes(bgr, Detect(bgr)))
                        {
                            var box = piece.Box;
                            box.Y += part.Y;
                            pieces.Add(new Piece { Box = box, Text = piece.Text });
                        }
                _unloadTimer.Change(IdleUnloadMs, Timeout.Infinite);
                return Layout(pieces);
            }
        }

        /// <summary>超过这个高度（滚动截图）就分段识别：整张缩到 DetMaxSide 以内字会小得认不出</summary>
        public const int TallHeight = 2400;
        private const int PartHeight = 1400, PartSearch = 400;

        /// <summary>长图切成几段，切口选在附近最「平」的一行（行间空白），不切断文字</summary>
        private static List<Rectangle> Split(Bitmap source)
        {
            var parts = new List<Rectangle>();
            int top = 0;
            if (source.Height > TallHeight)
                while (source.Height - top > PartHeight + PartSearch)
                {
                    int cut = QuietRow(source, top + PartHeight - PartSearch, top + PartHeight);
                    parts.Add(new Rectangle(0, top, source.Width, cut - top));
                    top = cut;
                }
            parts.Add(new Rectangle(0, top, source.Width, source.Height - top));
            return parts;
        }

        private static int QuietRow(Bitmap source, int from, int to)
        {
            int stride, w = source.Width, h = to - from;
            byte[] px;
            using (var band = source.Clone(new Rectangle(0, from, w, h), PixelFormat.Format24bppRgb)) px = ReadBytes(band, out stride);
            var busy = new long[h];
            for (int y = 0; y < h; y++)
                for (int x = 1; x < w; x++)
                {
                    int d = Math.Abs(px[y * stride + x * 3 + 1] - px[y * stride + x * 3 - 2]);
                    if (d > 12) busy[y] += d;
                }
            // 取最长一段「平」行的中间，长度相同时取靠下的
            long quiet = long.MaxValue;
            foreach (var b in busy) quiet = Math.Min(quiet, b);
            int best = h - 1, bestRun = 0, run = 0;
            for (int y = 0; y < h; y++)
            {
                run = busy[y] <= quiet + 24 ? run + 1 : 0;
                if (run >= bestRun && run > 0) { bestRun = run; best = y - run / 2; }
            }
            return from + best;
        }

        // ---------- 图片数据：24 位 BGR 连续字节 ----------

        private sealed class Bgr : IDisposable
        {
            public int Width, Height, Stride;
            public byte[] Data;
            public Bitmap Bitmap; // 24bpp 副本，裁剪缩放用

            public static Bgr From(Bitmap src)
            {
                var bmp = new Bitmap(src.Width, src.Height, PixelFormat.Format24bppRgb);
                using (var g = Graphics.FromImage(bmp))
                {
                    g.Clear(Color.White); // 透明像素按白底
                    g.DrawImage(src, new Rectangle(0, 0, src.Width, src.Height), 0, 0, src.Width, src.Height, GraphicsUnit.Pixel);
                }
                var b = new Bgr { Width = bmp.Width, Height = bmp.Height, Bitmap = bmp };
                b.Data = ReadBytes(bmp, out b.Stride);
                return b;
            }

            public void Dispose() { Bitmap.Dispose(); }
        }

        private static byte[] ReadBytes(Bitmap bmp, out int stride)
        {
            var data = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                stride = data.Stride;
                var bytes = new byte[stride * bmp.Height];
                Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
                return bytes;
            }
            finally { bmp.UnlockBits(data); }
        }

        /// <summary>把 src 的 srcRect 区域缩放成 w×h（双线性），返回 BGR 字节</summary>
        private static byte[] Resample(Bitmap src, RectangleF srcRect, int w, int h, out int stride)
        {
            using (var dst = new Bitmap(w, h, PixelFormat.Format24bppRgb))
            {
                using (var g = Graphics.FromImage(dst))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBilinear;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    using (var attrs = new ImageAttributes())
                    {
                        attrs.SetWrapMode(WrapMode.TileFlipXY); // 边缘不混进黑边
                        g.DrawImage(src, new Rectangle(0, 0, w, h), srcRect.X, srcRect.Y, srcRect.Width, srcRect.Height, GraphicsUnit.Pixel, attrs);
                    }
                }
                return ReadBytes(dst, out stride);
            }
        }

        // ---------- 检测 ----------

        private static readonly float[] DetMean = { 0.485f, 0.456f, 0.406f };
        private static readonly float[] DetStd = { 0.229f, 0.224f, 0.225f };

        private static List<RectangleF> Detect(Bgr img)
        {
            // 四周补一圈边（用边缘颜色），贴着截图边缘的文字也能检测到
            const int pad = 12;
            int pw = img.Width + pad * 2, ph = img.Height + pad * 2;
            // 界面上的字（12–16px）对检测模型偏小：放大 2 倍检测，漏检少很多（实测 1× 时一整行小字只认出最后两个词）；
            // 整屏这样的大图按长边 DetMaxSide 封顶
            float scale = Math.Max(DetUpscale, Math.Min(4f, (float)DetMinSide / Math.Min(pw, ph)));
            scale = Math.Min(scale, (float)DetMaxSide / Math.Max(pw, ph));
            int w = Math.Max(32, (int)Math.Round(pw * scale / 32) * 32);
            int h = Math.Max(32, (int)Math.Round(ph * scale / 32) * 32);
            float sx = (float)w / pw, sy = (float)h / ph;

            int stride;
            byte[] bytes;
            using (var padded = new Bitmap(pw, ph, PixelFormat.Format24bppRgb))
            {
                using (var g = Graphics.FromImage(padded))
                {
                    g.Clear(BorderColor(img));
                    g.DrawImageUnscaled(img.Bitmap, pad, pad);
                }
                bytes = Resample(padded, new RectangleF(0, 0, pw, ph), w, h, out stride);
            }

            var input = new float[3 * w * h];
            int plane = w * h;
            for (int y = 0; y < h; y++)
            {
                int row = y * stride;
                for (int x = 0; x < w; x++)
                {
                    int p = row + x * 3, o = y * w + x;
                    for (int c = 0; c < 3; c++)
                        input[c * plane + o] = (bytes[p + c] / 255f - DetMean[c]) / DetStd[c];
                }
            }
            int oh = 0, ow = 0;
            var prob = _det.Run(input, new long[] { 1, 3, h, w }, output =>
            {
                oh = (int)output.Shape[2];
                ow = (int)output.Shape[3];
                var map = new float[oh * ow];
                Marshal.Copy(output.Data, map, 0, map.Length);
                return map;
            });

            var boxes = new List<RectangleF>();
            var visited = new bool[ow * oh];
            var queue = new int[ow * oh];
            for (int start = 0; start < prob.Length; start++)
            {
                if (visited[start] || prob[start] <= DetThreshold) continue;
                // 连通区域（8 邻接）
                int head = 0, tail = 0;
                queue[tail++] = start;
                visited[start] = true;
                int minX = int.MaxValue, minY = int.MaxValue, maxX = -1, maxY = -1;
                while (head < tail)
                {
                    int i = queue[head++];
                    int x = i % ow, y = i / ow;
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                    for (int dy = -1; dy <= 1; dy++)
                    {
                        int ny = y + dy;
                        if (ny < 0 || ny >= oh) continue;
                        for (int dx = -1; dx <= 1; dx++)
                        {
                            int nx = x + dx;
                            if (nx < 0 || nx >= ow) continue;
                            int j = ny * ow + nx;
                            if (visited[j] || prob[j] <= DetThreshold) continue;
                            visited[j] = true;
                            queue[tail++] = j;
                        }
                    }
                }
                int bw = maxX - minX + 1, bh = maxY - minY + 1;
                if (Math.Min(bw, bh) < 3) continue;
                // 框内平均概率（PaddleOCR 的 fast 模式）
                double sum = 0;
                for (int y = minY; y <= maxY; y++)
                    for (int x = minX; x <= maxX; x++) sum += prob[y * ow + x];
                if (sum / (bw * bh) < BoxThreshold) continue;
                // unclip：向外扩 面积 × 比例 / 周长
                float d = bw * bh * UnclipRatio / (2f * (bw + bh));
                float left = minX - d, top = minY - d, right = maxX + 1 + d, bottom = maxY + 1 + d;
                if (Math.Min(right - left, bottom - top) < 5) continue;
                // 映射回原图（去掉补的边）
                float ox = left / sx - pad, oy = top / sy - pad, ox2 = right / sx - pad, oy2 = bottom / sy - pad;
                ox = Math.Max(0, ox); oy = Math.Max(0, oy);
                ox2 = Math.Min(img.Width, ox2); oy2 = Math.Min(img.Height, oy2);
                if (ox2 - ox < 2 || oy2 - oy < 2) continue;
                boxes.Add(new RectangleF(ox, oy, ox2 - ox, oy2 - oy));
            }
            return boxes;
        }

        /// <summary>截图四条边的平均颜色（补边用，免得补出一圈「边框」被当成文字）</summary>
        private static Color BorderColor(Bgr img)
        {
            long b = 0, g = 0, r = 0, n = 0;
            Action<int, int> add = (x, y) =>
            {
                int p = y * img.Stride + x * 3;
                b += img.Data[p]; g += img.Data[p + 1]; r += img.Data[p + 2]; n++;
            };
            for (int x = 0; x < img.Width; x++) { add(x, 0); add(x, img.Height - 1); }
            for (int y = 0; y < img.Height; y++) { add(0, y); add(img.Width - 1, y); }
            return Color.FromArgb((int)(r / n), (int)(g / n), (int)(b / n));
        }

        // ---------- 识别 ----------

        private struct Piece { public RectangleF Box; public string Text; }

        private static List<Piece> RecognizeBoxes(Bgr img, List<RectangleF> boxes)
        {
            var result = new List<Piece>();
            if (boxes.Count == 0) return result;
            // 按宽高比排序分批：同批宽度相近，补的 0 少
            var order = new List<int>();
            for (int i = 0; i < boxes.Count; i++) order.Add(i);
            order.Sort((a, b) => (boxes[a].Width / boxes[a].Height).CompareTo(boxes[b].Width / boxes[b].Height));

            // 一批一批顺序跑：多批并行反而更慢（ORT 的线程池互相抢 CPU，实测）
            var texts = new string[boxes.Count];
            for (int startIdx = 0; startIdx < order.Count; )
            {
                // 识别模型有全局注意力，宽图成批跑比一张张跑慢得多：一批的总宽度（张数 × 最宽）不超过 RecBatchWidth
                int n = 0;
                int batchW = RecHeight;
                while (startIdx + n < order.Count && n < RecBatchMax)
                {
                    var bx = boxes[order[startIdx + n]];
                    int w = Math.Min(RecMaxWidth, (int)Math.Ceiling(RecHeight * bx.Width / bx.Height));
                    int widest = Math.Max(batchW, w);
                    if (n > 0 && (n + 1) * widest > RecBatchWidth) break;
                    batchW = widest;
                    n++;
                }
                var idx = new int[n];
                for (int k = 0; k < n; k++) idx[k] = order[startIdx + k];
                startIdx += n;
                int plane = RecHeight * batchW;
                var input = new float[n * 3 * plane]; // 0 = 归一化后的灰（右侧补齐）
                for (int k = 0; k < n; k++)
                {
                    var bx = boxes[idx[k]];
                    int w = Math.Max(1, Math.Min(batchW, (int)Math.Ceiling(RecHeight * bx.Width / bx.Height)));
                    int stride;
                    var bytes = Resample(img.Bitmap, bx, w, RecHeight, out stride);
                    int baseIdx = k * 3 * plane;
                    for (int y = 0; y < RecHeight; y++)
                        for (int x = 0; x < w; x++)
                        {
                            int p = y * stride + x * 3, o = y * batchW + x;
                            for (int c = 0; c < 3; c++) input[baseIdx + c * plane + o] = bytes[p + c] / 127.5f - 1f;
                        }
                }
                var decoded = _rec.Run(input, new long[] { n, 3, RecHeight, batchW }, output =>
                {
                    int steps = (int)output.Shape[1], classes = (int)output.Shape[2];
                    var row = new float[classes];
                    var list = new string[n];
                    for (int k = 0; k < n; k++) list[k] = CtcDecode(output.Data, (long)k * steps * classes, steps, row);
                    return list;
                });
                for (int k = 0; k < n; k++) texts[idx[k]] = decoded[k];
            }
            for (int i = 0; i < boxes.Count; i++)
                if (!string.IsNullOrEmpty(texts[i])) result.Add(new Piece { Box = boxes[i], Text = texts[i] });
            return result;
        }

        /// <summary>CTC 贪心解码：每一列取概率最大的字符，去掉空白（0）和连续重复；row 是复用的一行缓冲</summary>
        private static string CtcDecode(IntPtr data, long offset, int steps, float[] row)
        {
            int classes = row.Length;
            var sb = new StringBuilder();
            int last = 0;
            double scoreSum = 0;
            int scoreCount = 0;
            for (int t = 0; t < steps; t++)
            {
                Marshal.Copy(new IntPtr(data.ToInt64() + (offset + (long)t * classes) * 4), row, 0, classes);
                int best = 0;
                float bestP = row[0];
                for (int c = 1; c < classes; c++)
                    if (row[c] > bestP) { bestP = row[c]; best = c; }
                if (best != 0 && best != last && best - 1 < _dict.Length)
                {
                    sb.Append(_dict[best - 1]);
                    scoreSum += bestP;
                    scoreCount++;
                }
                last = best;
            }
            if (scoreCount == 0 || scoreSum / scoreCount < TextScoreThreshold) return null;
            return sb.ToString().Trim();
        }

        // ---------- 排版：片段 → 行 → 段落 ----------

        /// <summary>中日韩文字和全角标点：前后不加空格</summary>
        internal static bool IsCjk(char c)
        {
            return (c >= 0x2E80 && c <= 0x9FFF)   // 部首、假名、汉字
                || (c >= 0xAC00 && c <= 0xD7AF)   // 韩文
                || (c >= 0xF900 && c <= 0xFAFF)   // 兼容汉字
                || (c >= 0xFF00 && c <= 0xFFEF)   // 全角标点、字母
                || (c >= 0x3000 && c <= 0x303F);  // 中文标点
        }

        private struct LineInfo { public string Text; public float Top, Bottom, Left, Height; }

        private sealed class LineBuild { public List<Piece> Pieces = new List<Piece>(); public float Top, Bottom; }

        private static string Layout(List<Piece> pieces)
        {
            // 按竖直位置归行：和已有行的竖直重叠超过较矮者的一半就是同一行
            pieces.Sort((a, b) => a.Box.Top.CompareTo(b.Box.Top));
            var rows = new List<LineBuild>();
            foreach (var p in pieces)
            {
                LineBuild target = null;
                foreach (var row in rows)
                {
                    float overlap = Math.Min(row.Bottom, p.Box.Bottom) - Math.Max(row.Top, p.Box.Top);
                    if (overlap > 0.5f * Math.Min(row.Bottom - row.Top, p.Box.Height)) { target = row; break; }
                }
                if (target == null) { target = new LineBuild { Top = p.Box.Top, Bottom = p.Box.Bottom }; rows.Add(target); }
                else { target.Top = Math.Min(target.Top, p.Box.Top); target.Bottom = Math.Max(target.Bottom, p.Box.Bottom); }
                target.Pieces.Add(p);
            }
            rows.Sort((a, b) => a.Top.CompareTo(b.Top));

            var lines = new List<LineInfo>();
            foreach (var row in rows)
            {
                row.Pieces.Sort((a, b) => a.Box.Left.CompareTo(b.Box.Left));
                var sb = new StringBuilder();
                float prevRight = 0, height = row.Bottom - row.Top;
                foreach (var p in row.Pieces)
                {
                    if (sb.Length > 0)
                    {
                        char last = sb[sb.Length - 1], first = p.Text[0];
                        bool farApart = p.Box.Left - prevRight > height * 0.6f;
                        if (farApart || (!IsCjk(last) && !IsCjk(first))) sb.Append(' ');
                    }
                    sb.Append(p.Text);
                    prevRight = p.Box.Right;
                }
                if (sb.Length == 0) continue;
                lines.Add(new LineInfo { Text = sb.ToString(), Top = row.Top, Bottom = row.Bottom, Left = row.Pieces[0].Box.Left, Height = Math.Max(1, height) });
            }
            return MergeLines(lines);
        }

        /// <summary>行距明显大于正常行距（空行）就分段；同一段里英文行之间补空格，中文行直接相连</summary>
        private static string MergeLines(List<LineInfo> lines)
        {
            if (lines.Count == 0) return "";
            var heights = new List<float>();
            foreach (var l in lines) heights.Add(l.Height);
            heights.Sort();
            float typical = heights[heights.Count / 2];

            var sb = new StringBuilder(lines[0].Text);
            for (int i = 1; i < lines.Count; i++)
            {
                var prev = lines[i - 1];
                var cur = lines[i];
                // 检测框是扩过边的（unclip），相邻行的框几乎相接；行距用框高的比例判断
                float gap = cur.Top - prev.Bottom;
                bool newParagraph = gap > typical * 0.6f || gap < -typical * 0.5f; // 空行，或排在上一行上面（另一栏）
                if (newParagraph) sb.Append('\n');
                else
                {
                    char last = sb[sb.Length - 1];
                    char first = cur.Text[0];
                    if (!IsCjk(last) && !IsCjk(first))
                    {
                        if (last == '-' && sb.Length > 1 && char.IsLetter(sb[sb.Length - 2]) && char.IsLower(first))
                            sb.Length -= 1; // 英文行尾的断词连字符
                        else sb.Append(' ');
                    }
                }
                sb.Append(cur.Text);
            }
            return sb.ToString();
        }
    }
}
