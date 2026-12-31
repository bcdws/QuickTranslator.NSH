// 滚动截图的拼接：连续几帧同一区域的画面 → 一张长图。只做竖直方向，往下、往上滚都可以。
//
// 对位（Match）：每行分成最多 96 个小格取平均亮度，只看「变化过的列」里有明暗边缘的格子，
//   逐个尝试位移 d，看新画面的格子是否等于旧画面往下 d 行的格子，取吻合比例最高的。
//   这样不动的侧栏（列没变化）、吸顶 / 吸底的栏（整行没变化）都不参与，也不会被当成「没滚动」。
// 拼接（Add）：画布用绝对行号，新画面只写超出已有范围的部分，再往回多写半屏——
//   后加载出来的图片会补上，吸底栏只在最下面留一份，吸顶栏只在最上面留一份。
// 滚得太快、前后两帧没有重叠时返回 Lost，参照画面不变：往回滚到有重叠的地方就能接上。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace QuickTranslator.Shot
{
    internal enum StitchResult { Same, Moved, Lost, Full }

    internal sealed class Stitcher
    {
        private const int MaxCols = 96, SameTol = 3, MatchTol = 6, EdgeTol = 8, ChunkRows = 256;
        public const int MaxHeight = 30000;
        private const long MaxPixels = 100L * 1000 * 1000;

        private readonly int _w, _h, _cellW, _cols, _maxHeight;
        private byte[] _prev, _cur;       // 每格平均亮度，_h × _cols
        private int _pos;                 // 参照画面第一行的绝对行号
        private int _top, _end;           // 画布范围 [_top, _end)
        private readonly Dictionary<int, int[]> _chunks = new Dictionary<int, int[]>();

        public Stitcher(int width, int height)
        {
            _w = width;
            _h = height;
            _cellW = Math.Max(4, (width + MaxCols - 1) / MaxCols);
            _cols = Math.Max(1, width / _cellW);
            _maxHeight = (int)Math.Max(height, Math.Min(MaxHeight, MaxPixels / width));
        }

        public int Width { get { return _w; } }
        public int Height { get { return _end - _top; } }
        /// <summary>当前画面在长图里的起始行</summary>
        public int ViewTop { get { return _pos - _top; } }
        /// <summary>最近一次对上的位移（往下滚为正）</summary>
        public int LastShift { get; private set; }

        /// <param name="px">32 位像素，_w × _h，行间无空隙；调用后可以复用</param>
        public StitchResult Add(int[] px)
        {
            if (_cur == null) _cur = new byte[_h * _cols];
            Features(px, _cur);
            if (_prev == null)
            {
                _top = _pos = 0;
                _end = _h;
                Write(px, 0, _h);
                Swap();
                return StitchResult.Moved;
            }

            int d, head, foot;
            if (!Match(out d, out head, out foot)) return StitchResult.Lost;
            int pos = _pos + d;
            if (Math.Max(_end, pos + _h) - Math.Min(_top, pos) > _maxHeight) return StitchResult.Full;

            _pos = pos;
            if (_end - _top == _h && d == 0) Write(px, 0, _h); // 还没滚动：整屏以最新的为准
            else if (pos + _h > _end || (d == 0 && pos + _h == _end))
            {
                int from = Math.Max(head, Math.Min(_end - foot - pos, _h / 2));
                _end = pos + _h;
                Write(px, from, _h);
            }
            else if (pos < _top || (d == 0 && pos == _top))
            {
                int to = Math.Min(_h - foot, Math.Max(_top + head - pos, _h / 2));
                _top = pos;
                Write(px, 0, to);
            }
            Swap();
            if (d == 0) return StitchResult.Same;
            LastShift = d;
            return StitchResult.Moved;
        }

        private void Swap() { var t = _prev; _prev = _cur; _cur = t; }

        // ---------- 对位 ----------

        private void Features(int[] px, byte[] dst)
        {
            int div = _cellW * 8;
            for (int y = 0; y < _h; y++)
            {
                int p = y * _w, o = y * _cols;
                for (int c = 0; c < _cols; c++)
                {
                    int sum = 0;
                    for (int x = 0; x < _cellW; x++)
                    {
                        int v = px[p++];
                        sum += (v >> 16 & 255) * 2 + (v >> 8 & 255) * 5 + (v & 255);
                    }
                    dst[o + c] = (byte)(sum / div);
                }
            }
        }

        private static bool Differ(int a, int b, int tol) { int d = a - b; return d > tol || d < -tol; }

        private bool IsEdge(byte[] f, int y, int c)
        {
            int i = y * _cols + c;
            return (y > 0 && Differ(f[i], f[i - _cols], EdgeTol)) || (y < _h - 1 && Differ(f[i], f[i + _cols], EdgeTol));
        }

        /// <summary>新画面第 y 行 = 参照画面第 y + d 行；head / foot 是上下两头没有变化的行数</summary>
        private bool Match(out int d, out int head, out int foot)
        {
            d = head = foot = 0;
            // 变化过的列：滚动条、光标闪烁这类零星变化不算
            var active = new List<int>();
            int need = Math.Max(3, _h / 50);
            for (int c = 0; c < _cols; c++)
            {
                int n = 0;
                for (int i = c; i < _cur.Length; i += _cols) if (Differ(_cur[i], _prev[i], SameTol)) n++;
                if (n >= need) active.Add(c);
            }
            if (active.Count == 0) return true;

            Func<int, bool> rowChanged = y =>
            {
                foreach (int c in active) if (Differ(_cur[y * _cols + c], _prev[y * _cols + c], SameTol)) return true;
                return false;
            };
            while (head < _h && !rowChanged(head)) head++;
            while (foot < _h - head && !rowChanged(_h - 1 - foot)) foot++;

            var curEdges = new List<int>();
            var prevEdges = new List<int>();
            int still = 0, allEdges = 0, allStill = 0; // 没变的边缘格子：滚动范围内 / 整个高度
            for (int y = 0; y < _h; y++)
            {
                bool inBody = y >= head && y < _h - foot;
                foreach (int c in active)
                {
                    int i = y * _cols + c;
                    if (IsEdge(_cur, y, c))
                    {
                        bool same = !Differ(_cur[i], _prev[i], MatchTol);
                        allEdges++;
                        if (same) allStill++;
                        if (inBody) { curEdges.Add(i); if (same) still++; }
                    }
                    if (inBody && IsEdge(_prev, y, c)) prevEdges.Add(i);
                }
            }
            float stillShare = allEdges == 0 ? 0 : (float)allStill / allEdges;

            int body = _h - head - foot;
            int maxShift = body - Math.Max(24, body * 15 / 100);
            int minCount = Math.Max(24, (curEdges.Count + prevEdges.Count) / 12);
            var a = Sample(curEdges);
            var b = Sample(prevEdges);
            float factor = (float)(curEdges.Count + prevEdges.Count) / Math.Max(1, a.Length + b.Length);

            // 从小位移往大找，差不多好时取小的（重复的行、只剩一条分隔线重叠时不误判）
            var scores = new float[Math.Max(0, maxShift) * 2 + 1];
            int best = 0;
            float bestScore = 0;
            for (int k = 1; k <= maxShift; k++)
                for (int sign = 1; sign >= -1; sign -= 2)
                {
                    int s = k * sign;
                    float score = Score(a, b, s, head, _h - foot, minCount / factor);
                    scores[s + maxShift] = score;
                    if (score > bestScore + 0.01f) { best = s; bestScore = score; }
                }
            float second = 0;
            for (int i = 0; i < scores.Length; i++)
                if (Math.Abs(i - maxShift - best) > 3) second = Math.Max(second, scores[i]);

            // 大部分内容原地没动，位移的吻合度又没有明显更高：是悬停高亮在相似的行之间移动之类，不是滚动
            bool stayed = stillShare >= 0.5f && bestScore < stillShare + 0.1f;
            // 画面里有视频、动图时吻合比例会低一些：只要明显好过其他位移也算
            if (best != 0 && !stayed && (bestScore >= 0.85f || (bestScore >= 0.55f && bestScore - second >= 0.12f)))
            {
                d = best;
                return true;
            }
            // 没滚动，只是局部变了（图片加载出来、鼠标悬停高亮、动图）
            bool local = curEdges.Count == 0 ? prevEdges.Count == 0 : still >= curEdges.Count * 0.5f;
            head = foot = 0;
            return local || (stillShare >= 0.6f && body < _h * 0.6f);
        }

        private static int[] Sample(List<int> all)
        {
            const int max = 3000;
            if (all.Count <= max) return all.ToArray();
            var r = new int[max];
            for (int i = 0; i < max; i++) r[i] = all[(int)((long)i * all.Count / max)];
            return r;
        }

        private float Score(int[] curEdges, int[] prevEdges, int d, int top, int bottom, float minCount)
        {
            int lo = top * _cols, hi = bottom * _cols, off = d * _cols, n = 0, hit = 0;
            for (int k = 0; k < curEdges.Length; k++)
            {
                int i = curEdges[k], j = i + off;
                if (j < lo || j >= hi) continue;
                n++;
                if (!Differ(_cur[i], _prev[j], MatchTol)) hit++;
            }
            for (int k = 0; k < prevEdges.Length; k++)
            {
                int i = prevEdges[k], j = i - off;
                if (j < lo || j >= hi) continue;
                n++;
                if (!Differ(_prev[i], _cur[j], MatchTol)) hit++;
            }
            return n < minCount || n == 0 ? 0 : (float)hit / n;
        }

        // ---------- 画布：按 256 行一块存，往上往下都能长 ----------

        private static int ChunkOf(int row) { return row >= 0 ? row / ChunkRows : (row + 1) / ChunkRows - 1; }

        private void Write(int[] px, int from, int to)
        {
            for (int y = from; y < to; y++)
            {
                int row = _pos + y, key = ChunkOf(row);
                int[] chunk;
                if (!_chunks.TryGetValue(key, out chunk)) _chunks[key] = chunk = new int[ChunkRows * _w];
                Array.Copy(px, y * _w, chunk, (row - key * ChunkRows) * _w, _w);
            }
        }

        public Bitmap ToBitmap()
        {
            var bmp = new Bitmap(_w, Height, PixelFormat.Format32bppRgb);
            var data = bmp.LockBits(new Rectangle(0, 0, _w, Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
            try
            {
                for (int row = _top; row < _end; row++)
                {
                    int key = ChunkOf(row);
                    Marshal.Copy(_chunks[key], (row - key * ChunkRows) * _w, new IntPtr(data.Scan0.ToInt64() + (long)(row - _top) * data.Stride), _w);
                }
            }
            finally { bmp.UnlockBits(data); }
            return bmp;
        }

        /// <summary>预览：长图按宽度缩小，高度放不下时显示当前画面附近的一段</summary>
        public Bitmap Preview(int maxWidth, int maxHeight)
        {
            float scale = Math.Min(1f, (float)maxWidth / _w);
            int pw = Math.Max(1, (int)(_w * scale)), ph = Math.Max(1, Math.Min(maxHeight, (int)(Height * scale)));
            int span = Math.Min(Height, (int)(ph / scale));
            int start = _top + Math.Max(0, Math.Min(ViewTop + _h / 2 - span / 2, Height - span));
            var px = new int[pw * ph];
            const int sub = 3; // 每个像素取 3×3 个点平均
            for (int y = 0; y < ph; y++)
                for (int x = 0; x < pw; x++)
                {
                    int r = 0, g = 0, b = 0;
                    for (int j = 0; j < sub; j++)
                    {
                        int row = Math.Min(_end - 1, start + (int)((y + (j + 0.5f) / sub) / scale)), key = ChunkOf(row);
                        var chunk = _chunks[key];
                        int line = (row - key * ChunkRows) * _w;
                        for (int i = 0; i < sub; i++)
                        {
                            int v = chunk[line + Math.Min(_w - 1, (int)((x + (i + 0.5f) / sub) / scale))];
                            r += v >> 16 & 255; g += v >> 8 & 255; b += v & 255;
                        }
                    }
                    px[y * pw + x] = 255 << 24 | r / 9 << 16 | g / 9 << 8 | b / 9;
                }
            var bmp = new Bitmap(pw, ph, PixelFormat.Format32bppArgb);
            var data = bmp.LockBits(new Rectangle(0, 0, pw, ph), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            try { Marshal.Copy(px, 0, data.Scan0, px.Length); }
            finally { bmp.UnlockBits(data); }
            return bmp;
        }
    }
}
