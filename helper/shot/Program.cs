// Quick Translator 截图助手（shot.exe）：截图翻译、截图标注、贴图。
// 交互参照 PixPin 的截图：按快捷键先冻结整个桌面，再在冻结的画面上框选——
//   - 鼠标下的窗口 / 控件自动高亮（Tab 在「控件」和「整个窗口」之间切换），单击选中，拖动自己画框；
//   - 放大镜显示坐标和像素颜色（C 复制颜色，Shift 切换 RGB / HEX），方向键逐像素移动光标；
//   - 选好后 8 个手柄调大小、拖动移动；工具栏：矩形、椭圆、箭头、画笔、记号笔、马赛克、文字、序号，撤销 / 重做，
//     滚动截图、翻译、识别文字、贴图、保存、复制；
//   - 滚动截图：回到真实桌面，边滚动边把选区里的画面拼成长图（Scroll.cs、Stitcher.cs）；
//   - 贴图：截图钉在屏幕最上层，拖动、滚轮缩放、Ctrl+滚轮调透明度，右键菜单。
// 翻译 / 识别文字：截图区域用本地 PP-OCRv5 模型（ONNX Runtime，见 Ocr.cs）识别，文字交给主程序的查词弹框；
// 主程序设置为「AI 识图」时不跑本地 OCR，只把截图存到数据目录，主程序发给模型。
//
// 编译（只需系统自带的 .NET Framework csc，见 helper/build.ps1）。
// 用法：shot.exe --hotkey alt+w --ocr local --theme system
// 协议：stdout 每行一个 JSON 事件（UTF-8）：
//   {"event":"ready"}
//   {"event":"hotkey","ok":true|false,"hotkey":"alt+w","request":1}   注册结果。录制时回传请求号，常规配置为 0。
//   {"event":"shot","state":"open"|"scroll"|"cancel"|"done","action":..}  截图界面打开 / 开始滚动截图 / 取消 / 完成（记日志用）
//   {"event":"result","action":"translate"|"ocr","image":"shots/last.png","x":..,"y":..,"w":..,"h":..,
//      "text":..（本地 OCR 的结果）, "ocrError":..（本地 OCR 不可用）}   x/y/w/h 是截图区域的屏幕物理像素
//   {"event":"focus","ok":..} / {"event":"error","message":..,"stack":..}
// stdin 每行一条命令：shot（开始截图）、config hotkey=<键> ocr=<local|ai> theme=<system|light|dark|pink> [request=<编号>]、focus <URL 编码的窗口标题>、quit。
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace QuickTranslator.Shot
{
    internal static class Program
    {
        private const string MutexName = @"Local\QuickTranslator.Shot.SingleInstance";
        private static Mutex _mutex;
        private static HostWindow _host;
        private static OverlayForm _overlay;
        private static ScrollSession _scroll;

        /// <summary>识别方式：local = 本地 PP-OCRv5 模型；ai = 不在本进程识别，交给主程序</summary>
        internal static string OcrMode = "local";
        private static string _hotkey = "";

        [STAThread]
        private static int Main(string[] args)
        {
            // 物理像素坐标：多块不同缩放比例的屏幕也能逐像素对齐
            try { Native.SetProcessDpiAwarenessContext(Native.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); }
            catch (EntryPointNotFoundException) { try { Native.SetProcessDPIAware(); } catch { } }

            // 自测：shot.exe --ocr-file 图片路径 [次数] → 把识别结果打到 stdout 后退出（多次时每次一行，看预热后的耗时）
            if ((args.Length == 2 || args.Length == 3) && args[0] == "--ocr-file")
            {
                try
                {
                    int runs = args.Length == 3 ? Math.Max(1, int.Parse(args[2])) : 1;
                    using (var bmp = new Bitmap(args[1]))
                    for (int run = 0; run < runs; run++)
                    {
                        var sw = Stopwatch.StartNew();
                        var text = Ocr.Recognize(bmp);
                        Emit("{\"event\":\"ocr\",\"ms\":" + sw.ElapsedMilliseconds + ",\"text\":\"" + JsonEscape(text) + "\"}");
                    }
                    return 0;
                }
                catch (Exception e) { EmitError("ocr-file", e); return 1; }
            }

            WatchStdin();

            _mutex = new Mutex(false, MutexName);
            try
            {
                if (!_mutex.WaitOne(0))
                {
                    Emit("{\"event\":\"waiting\"}");
                    _mutex.WaitOne();
                }
            }
            catch (AbandonedMutexException) { }

            AppDomain.CurrentDomain.UnhandledException += (s, e) =>
            {
                var ex = e.ExceptionObject as Exception;
                if (ex != null) EmitError("unhandled", ex);
            };
            Application.ThreadException += (s, e) => EmitError("ui", e.Exception);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string hotkey = "alt+w";
            for (int i = 0; i + 1 < args.Length; i += 2)
            {
                if (args[i] == "--hotkey") hotkey = args[i + 1];
                else if (args[i] == "--ocr") OcrMode = args[i + 1] == "ai" ? "ai" : "local";
                else if (args[i] == "--theme") UiTheme.Name = args[i + 1];
            }

            _host = new HostWindow();
            ApplyHotkey(hotkey);
            Emit("{\"event\":\"ready\"}");
            Application.Run();
            return 0;
        }

        // ---------- 全局快捷键 ----------

        private static int _hotkeyId;

        private static void ApplyHotkey(string spec, int request = 0)
        {
            spec = (spec ?? "").Trim().ToLowerInvariant();
            if (spec == _hotkey && request == 0) return;
            bool ok = true;
            if (spec != _hotkey)
            {
                // 两个 ID 轮换，只有新组合注册成功才释放原组合。失败时仍可重试同一个键。
                int nextId = spec == "none" ? 0 : (_hotkeyId == 1 ? 2 : 1);
                uint mods, vk;
                ok = nextId == 0 || (ParseHotkey(spec, out mods, out vk)
                    && Native.RegisterHotKey(_host.Handle, nextId, mods | Native.MOD_NOREPEAT, vk));
                if (ok)
                {
                    if (_hotkeyId != 0) Native.UnregisterHotKey(_host.Handle, _hotkeyId);
                    _hotkeyId = nextId;
                    _hotkey = spec;
                }
            }
            Emit("{\"event\":\"hotkey\",\"ok\":" + (ok ? "true" : "false") + ",\"hotkey\":\"" + JsonEscape(spec)
                + "\",\"request\":" + request + "}");
        }

        /// <summary>"ctrl+alt+a" / "alt+w" / "f1" / "shift+printscreen" → 修饰键 + 虚拟键码</summary>
        internal static bool ParseHotkey(string spec, out uint mods, out uint vk)
        {
            mods = 0;
            vk = 0;
            foreach (var raw in spec.Split('+'))
            {
                var part = raw.Trim();
                if (part == "ctrl" || part == "control") mods |= Native.MOD_CONTROL;
                else if (part == "alt") mods |= Native.MOD_ALT;
                else if (part == "shift") mods |= Native.MOD_SHIFT;
                else if (part == "win" || part == "meta" || part == "super") mods |= Native.MOD_WIN;
                else if (part.Length == 1 && char.IsLetterOrDigit(part[0])) vk = char.ToUpperInvariant(part[0]);
                else if (part.Length >= 2 && part[0] == 'f' && char.IsDigit(part[1]))
                {
                    int n;
                    if (!int.TryParse(part.Substring(1), out n) || n < 1 || n > 24) return false;
                    vk = (uint)(0x70 + n - 1);
                }
                else if (part == "printscreen" || part == "prtsc" || part == "print") vk = 0x2C;
                else if (part == "space") vk = 0x20;
                else if (part == "`" || part == "backquote") vk = 0xC0;
                else return false;
            }
            return vk != 0;
        }

        // ---------- 截图 ----------

        internal static void StartShot()
        {
            if (_overlay != null && !_overlay.IsDisposed)
            {
                Native.ForceForeground(_overlay.Handle);
                return;
            }
            if (_scroll != null) return; // 正在滚动截图
            try
            {
                var overlay = new OverlayForm();
                _overlay = overlay;
                overlay.FormClosed += (s, e) => { if (_overlay == overlay) _overlay = null; };
                overlay.Show();
                overlay.Activate();
                Native.ForceForeground(overlay.Handle);
                Emit("{\"event\":\"shot\",\"state\":\"open\"}");
                if (OcrMode == "local") Ocr.Prewarm();
            }
            catch (Exception e)
            {
                _overlay = null;
                EmitError("shot", e);
            }
        }

        /// <summary>截图界面关掉后，对同一块区域开始滚动截图</summary>
        internal static void StartScroll(Rectangle region)
        {
            try
            {
                var session = new ScrollSession(region);
                _scroll = session;
                session.Closed += () => { if (_scroll == session) _scroll = null; };
                session.Start();
                Emit("{\"event\":\"shot\",\"state\":\"scroll\",\"w\":" + region.Width + ",\"h\":" + region.Height + "}");
            }
            catch (Exception e)
            {
                if (_scroll != null) _scroll.Close();
                _scroll = null;
                EmitError("scroll", e);
            }
        }

        /// <summary>
        /// 翻译 / 识别文字：截图存到数据目录 shots/last.png（进程的当前目录就是主程序的数据目录），
        /// 本地 OCR 模式下顺带识别；结果通过 result 事件交给主程序。
        /// </summary>
        internal static void RecognizeAndSend(Bitmap image, string action, Rectangle screenRect)
        {
            var copy = new Bitmap(image);
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    var sw = Stopwatch.StartNew();
                    Directory.CreateDirectory("shots");
                    const string rel = "shots/last.png";
                    copy.Save(Path.Combine("shots", "last.png"), System.Drawing.Imaging.ImageFormat.Png);
                    string text = null, ocrError = null;
                    // 很长的滚动截图发给模型会被压缩到看不清字：一律在本地分段识别
                    if (OcrMode == "local" || copy.Height > Ocr.TallHeight)
                    {
                        try { text = Ocr.Recognize(copy); }
                        catch (Exception e) { ocrError = e.Message; }
                    }
                    var sb = new StringBuilder();
                    sb.Append("{\"event\":\"result\",\"action\":\"").Append(action)
                        .Append("\",\"image\":\"").Append(rel)
                        .Append("\",\"x\":").Append(screenRect.X).Append(",\"y\":").Append(screenRect.Y)
                        .Append(",\"w\":").Append(screenRect.Width).Append(",\"h\":").Append(screenRect.Height)
                        .Append(",\"ms\":").Append(sw.ElapsedMilliseconds);
                    if (text != null) sb.Append(",\"text\":\"").Append(JsonEscape(text)).Append('"');
                    if (ocrError != null) sb.Append(",\"ocrError\":\"").Append(JsonEscape(ocrError)).Append('"');
                    sb.Append('}');
                    Emit(sb.ToString());
                }
                catch (Exception e) { EmitError("recognize", e); }
                finally { copy.Dispose(); }
            });
        }

        // ---------- stdin 命令 ----------

        private static void WatchStdin()
        {
            var t = new Thread(() =>
            {
                try
                {
                    string line;
                    while ((line = Console.ReadLine()) != null)
                    {
                        var cmd = line.Trim();
                        if (cmd == "quit") break;
                        if (cmd == "shot") RunOnUi(StartShot);
                        else if (cmd.StartsWith("config ")) RunOnUi(() => ApplyConfig(cmd.Substring(7)));
                        else if (cmd.StartsWith("focus ")) FocusWindow(Uri.UnescapeDataString(cmd.Substring(6)));
                    }
                }
                catch { }
                Environment.Exit(0);
            });
            t.IsBackground = true;
            t.Start();
        }

        private static void ApplyConfig(string args)
        {
            string hotkey = null;
            int request = 0;
            foreach (var pair in args.Split(' '))
            {
                int eq = pair.IndexOf('=');
                if (eq <= 0) continue;
                var key = pair.Substring(0, eq);
                var value = pair.Substring(eq + 1);
                if (key == "hotkey") hotkey = value;
                else if (key == "request") int.TryParse(value, out request);
                else if (key == "ocr") OcrMode = value == "ai" ? "ai" : "local";
                else if (key == "theme") UiTheme.Name = value;
            }
            if (hotkey != null) ApplyHotkey(hotkey, request);
        }

        private static void RunOnUi(Action action)
        {
            // 宿主窗口在 UI 线程建好之前收到的命令：等一下（启动后几十毫秒内）
            for (int i = 0; i < 100 && (_host == null || !_host.IsReady); i++) Thread.Sleep(20);
            if (_host == null || !_host.IsReady) return;
            _host.Post(action);
        }

        private static void FocusWindow(string title)
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    var waited = Stopwatch.StartNew();
                    IntPtr hwnd;
                    while ((hwnd = FindVisibleWindow(title)) == IntPtr.Zero && waited.ElapsedMilliseconds < 1500)
                        Thread.Sleep(20);
                    bool ok = hwnd != IntPtr.Zero && Native.ForceForeground(hwnd);
                    Emit("{\"event\":\"focus\",\"ok\":" + (ok ? "true" : "false") + ",\"ms\":" + waited.ElapsedMilliseconds + "}");
                }
                catch (Exception e) { EmitError("focus", e); }
            });
        }

        private static IntPtr FindVisibleWindow(string title)
        {
            IntPtr found = IntPtr.Zero;
            var sb = new StringBuilder(256);
            Native.EnumWindows((h, l) =>
            {
                if (!Native.IsWindowVisible(h)) return true;
                sb.Length = 0;
                Native.GetWindowText(h, sb, sb.Capacity);
                if (sb.ToString() != title) return true;
                found = h;
                return false;
            }, IntPtr.Zero);
            return found;
        }

        // ---------- stdout 行协议 ----------

        private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);
        private static readonly object OutLock = new object();

        internal static string JsonEscape(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length + 8);
            foreach (var c in s)
            {
                if (c == '"' || c == '\\') sb.Append('\\').Append(c);
                else if (c < ' ') sb.Append("\\u").Append(((int)c).ToString("x4"));
                else sb.Append(c);
            }
            return sb.ToString();
        }

        internal static void Emit(string line)
        {
            try
            {
                lock (OutLock)
                {
                    var bytes = Utf8NoBom.GetBytes(line + "\n");
                    var stdout = Console.OpenStandardOutput();
                    stdout.Write(bytes, 0, bytes.Length);
                    stdout.Flush();
                }
            }
            catch { }
        }

        internal static void EmitError(string where, Exception e)
        {
            Emit("{\"event\":\"error\",\"message\":\"" + JsonEscape(where + ": " + e.GetType().Name + " " + e.Message)
                + "\",\"stack\":\"" + JsonEscape(e.StackTrace ?? "") + "\"}");
        }
    }

    /// <summary>隐藏的宿主窗口：接收全局快捷键（WM_HOTKEY），把 stdin 线程的命令转到 UI 线程执行</summary>
    internal sealed class HostWindow : NativeWindow
    {
        private const int WM_APP_RUN = 0x8001;
        private readonly System.Collections.Concurrent.ConcurrentQueue<Action> _queue = new System.Collections.Concurrent.ConcurrentQueue<Action>();
        public volatile bool IsReady;

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);

        public HostWindow()
        {
            CreateHandle(new CreateParams { Caption = "QuickTranslator.Shot.Host" });
            IsReady = true;
        }

        public void Post(Action action)
        {
            _queue.Enqueue(action);
            PostMessage(Handle, WM_APP_RUN, IntPtr.Zero, IntPtr.Zero);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_HOTKEY)
            {
                Program.StartShot();
                return;
            }
            if (m.Msg == WM_APP_RUN)
            {
                Action a;
                while (_queue.TryDequeue(out a))
                {
                    try { a(); }
                    catch (Exception e) { Program.EmitError("command", e); }
                }
                return;
            }
            base.WndProc(ref m);
        }
    }
}
