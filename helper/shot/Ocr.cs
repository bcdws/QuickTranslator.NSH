// Windows 自带 OCR（Windows.Media.Ocr）。系统自带的 csc 直接引用 System32\WinMetadata 下的 winmd：
// 不引用 System.Runtime.WindowsRuntime（它绑定的是 SDK 里的合并元数据 Windows.winmd，系统里没有），
// 所以不用 await / AsTask，异步操作自己轮询等待（本来就在后台线程上跑）。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Text;
using System.Threading;
using Windows.Foundation;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace QuickTranslator.Shot
{
    internal static class Ocr
    {
        private static OcrEngine _engine;
        private static readonly object EngineLock = new object();

        private static T Wait<T>(IAsyncOperation<T> op)
        {
            var deadline = DateTime.UtcNow.AddSeconds(20);
            while (op.Status == AsyncStatus.Started)
            {
                if (DateTime.UtcNow > deadline) { op.Cancel(); throw new TimeoutException("ocr-timeout"); }
                Thread.Sleep(2);
            }
            if (op.Status != AsyncStatus.Completed)
                throw new InvalidOperationException("ocr-" + op.Status.ToString().ToLowerInvariant() + (op.ErrorCode != null ? " " + op.ErrorCode.Message : ""));
            return op.GetResults();
        }

        private static OcrEngine Engine()
        {
            lock (EngineLock)
            {
                if (_engine != null) return _engine;
                _engine = OcrEngine.TryCreateFromUserProfileLanguages();
                if (_engine == null)
                {
                    // 用户语言没有 OCR 包：用系统里装了的任意一个
                    foreach (var lang in OcrEngine.AvailableRecognizerLanguages)
                    {
                        _engine = OcrEngine.TryCreateFromLanguage(lang);
                        if (_engine != null) break;
                    }
                }
                if (_engine == null) throw new InvalidOperationException("ocr-unavailable");
                // 主引擎不是英文时，另备一个英文引擎（系统装了英文 OCR 才有）：识别出来基本是英文就用它重认一遍
                if (!_engine.RecognizerLanguage.LanguageTag.StartsWith("en", StringComparison.OrdinalIgnoreCase))
                {
                    foreach (var lang in OcrEngine.AvailableRecognizerLanguages)
                    {
                        if (!lang.LanguageTag.StartsWith("en", StringComparison.OrdinalIgnoreCase)) continue;
                        _english = OcrEngine.TryCreateFromLanguage(lang);
                        if (_english != null) break;
                    }
                }
                return _engine;
            }
        }

        private static OcrEngine _english;

        /// <summary>识别图片里的文字，按段落整理：同一段的行连起来，段落之间换行</summary>
        public static string Recognize(Bitmap source)
        {
            var engine = Engine();
            // 界面里的小字放大一些识别更准（试过 1×/1.5×/2×/3×，1.5× 中英文整体最好）；太大的图缩到引擎上限以内
            float factor = 1f;
            int longest = Math.Max(source.Width, source.Height);
            if (source.Height < 800 && longest * 1.5f <= OcrEngine.MaxImageDimension) factor = 1.5f;
            else if (longest > OcrEngine.MaxImageDimension) factor = (float)OcrEngine.MaxImageDimension / longest;

            using (var scaled = Scale(source, factor))
            {
                var softwareBitmap = ToSoftwareBitmap(scaled);
                var text = Layout(Wait(engine.RecognizeAsync(softwareBitmap)));
                if (_english != null && MostlyLatin(text)) text = Layout(Wait(_english.RecognizeAsync(softwareBitmap)));
                return text;
            }
        }

        private static bool MostlyLatin(string text)
        {
            int latin = 0, cjk = 0;
            foreach (var c in text)
            {
                if (c < 0x250 && char.IsLetter(c)) latin++;
                else if (IsCjk(c) && char.IsLetter(c)) cjk++;
            }
            return latin > 0 && cjk * 10 < latin;
        }

        private static Bitmap Scale(Bitmap src, float factor)
        {
            int w = Math.Max(1, (int)Math.Round(src.Width * factor));
            int h = Math.Max(1, (int)Math.Round(src.Height * factor));
            var dst = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(dst))
            {
                g.Clear(Color.White);
                g.InterpolationMode = factor == 1f ? InterpolationMode.NearestNeighbor : InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(src, new Rectangle(0, 0, w, h), new Rectangle(0, 0, src.Width, src.Height), GraphicsUnit.Pixel);
            }
            return dst;
        }

        private static SoftwareBitmap ToSoftwareBitmap(Bitmap bmp)
        {
            byte[] bytes;
            using (var ms = new MemoryStream())
            {
                bmp.Save(ms, ImageFormat.Bmp);
                bytes = ms.ToArray();
            }
            var stream = new InMemoryRandomAccessStream();
            var writer = new DataWriter(stream);
            writer.WriteBytes(bytes);
            Wait(writer.StoreAsync());
            writer.DetachStream();
            stream.Seek(0);
            var decoder = Wait(BitmapDecoder.CreateAsync(stream));
            return Wait(decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied));
        }

        // ---------- 排版：词 → 行 → 段落 ----------

        /// <summary>中日韩文字和全角标点：前后不加空格（Windows OCR 把每个汉字当成一个词返回）</summary>
        internal static bool IsCjk(char c)
        {
            return (c >= 0x2E80 && c <= 0x9FFF)   // 部首、假名、汉字
                || (c >= 0xAC00 && c <= 0xD7AF)   // 韩文
                || (c >= 0xF900 && c <= 0xFAFF)   // 兼容汉字
                || (c >= 0xFF00 && c <= 0xFFEF)   // 全角标点、字母
                || (c >= 0x3000 && c <= 0x303F);  // 中文标点
        }

        internal static string JoinWords(IList<string> words)
        {
            var sb = new StringBuilder();
            foreach (var w in words)
            {
                if (string.IsNullOrEmpty(w)) continue;
                // 中英混排时汉字和英文单词之间也不加空格（原文多半没有）
                if (sb.Length > 0 && !IsCjk(sb[sb.Length - 1]) && !IsCjk(w[0]) && !IsClosingPunct(w[0])) sb.Append(' ');
                sb.Append(w);
            }
            return sb.ToString();
        }

        private static bool IsClosingPunct(char c)
        {
            return c == ',' || c == '.' || c == ';' || c == ':' || c == '!' || c == '?' || c == ')' || c == ']' || c == '}' || c == '%';
        }

        private struct LineInfo { public string Text; public float Top, Bottom, Left, Height; }

        private static string Layout(OcrResult result)
        {
            var lines = new List<LineInfo>();
            foreach (var line in result.Lines)
            {
                var words = new List<string>();
                float top = float.MaxValue, bottom = float.MinValue, left = float.MaxValue;
                foreach (var w in line.Words)
                {
                    words.Add(w.Text);
                    var r = w.BoundingRect;
                    top = Math.Min(top, (float)r.Y);
                    bottom = Math.Max(bottom, (float)(r.Y + r.Height));
                    left = Math.Min(left, (float)r.X);
                }
                var text = JoinWords(words);
                if (text.Length == 0) continue;
                lines.Add(new LineInfo { Text = text, Top = top, Bottom = bottom, Left = left, Height = Math.Max(1, bottom - top) });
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
                float gap = cur.Top - prev.Bottom;
                bool newParagraph = gap > typical * 0.9f || gap < -typical * 0.5f; // 空行，或排在上一行上面（另一栏）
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
