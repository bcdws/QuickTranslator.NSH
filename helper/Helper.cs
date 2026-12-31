// Quick Translator 鼠标取词助手。NSH 没有全局鼠标钩子（GlobalShortcut 只覆盖键盘），由本进程负责：
//   1. WH_MOUSE_LL 监听配置的键，按住超过 --delay 毫秒判定为取词；
//   2. 先用 UI Automation 直接读焦点控件的选中文本（不碰剪贴板），程序不支持 / 没读到再发 Ctrl+C 复制；
//   3. 长按已触发时吞掉松开事件，防止误点；
//   4. 同时带上窗口标题、鼠标坐标和选区所在段落，句子由主程序提取。
// 用法：helper.exe --button middle --delay 250 --context 1 --log-port 0（编译见 build.ps1）
// stdout 每行一个 JSON 事件：
//   {"event":"captured","source":"uia","text":..,"title":..,"paragraph":..,"x":..,"y":..}  直接读到选中文本
//   {"event":"captured","source":"clipboard","previous":..,"title":..,...}  已复制，文本在剪贴板
//   {"event":"skipped","reason":..} / {"event":"error","message":..} / ready / waiting / focus / log-server
// stdin 命令见 Common.cs。一次性模式：helper.exe --refresh-icons 让任务栏等重新读取程序图标后退出。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Automation.Text;

namespace QuickTranslator.Helper
{
    internal static class Program
    {
        // ---------- 参数 ----------
        private static readonly string[] ButtonNames = { "left", "right", "middle", "x1", "x2" };
        private static int _button;
        private static int _delayMs = 250;
        private static bool _captureContext = true; // --context 0：不读标题和段落
        private const int MoveTolerance = 10;       // 按住期间移动超过这个距离（拖动、鼠标手势）不取词

        // ---------- Win32（只有取词用到的） ----------
        private const int WH_MOUSE_LL = 14, WM_MOUSEMOVE = 0x0200;
        // 各键的按下消息；松开消息是它加 1
        private static readonly int[] DownMessages = { 0x0201, 0x0204, 0x0207, 0x020B, 0x020B };
        private const int MOUSE_DATA_OFFSET = 8; // MSLLHOOKSTRUCT 开头是 POINT pt（8 字节），接着是 mouseData

        private delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc proc, IntPtr module, uint threadId);
        [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr hook);
        [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hook, int nCode, IntPtr wParam, IntPtr lParam);
        [DllImport("kernel32.dll")] private static extern IntPtr GetModuleHandle(string name);
        [DllImport("user32.dll")] private static extern bool GetMessage(out Native.MSG msg, IntPtr hwnd, uint min, uint max);

        [DllImport("user32.dll")] private static extern uint GetClipboardSequenceNumber();
        [DllImport("user32.dll")] private static extern bool OpenClipboard(IntPtr owner);
        [DllImport("user32.dll")] private static extern bool CloseClipboard();
        [DllImport("user32.dll")] private static extern bool IsClipboardFormatAvailable(uint format);
        [DllImport("user32.dll")] private static extern IntPtr GetClipboardData(uint format);
        [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr mem);
        [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr mem);

        [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();
        [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
        [StructLayout(LayoutKind.Sequential)] private struct MONITORINFO { public int Size; public Native.RECT Monitor, Work; public uint Flags; }

        // ---------- 剪贴板 ----------
        private const int CopyTimeoutMs = 500, MaxRestoreLength = 200000;
        private const uint CF_UNICODETEXT = 13;

        /// <summary>剪贴板里的文本；没有文本、过长或打不开时为 null（不恢复）</summary>
        private static string ReadClipboardText()
        {
            if (!IsClipboardFormatAvailable(CF_UNICODETEXT)) return null;
            for (int attempt = 0; attempt < 5; attempt++, Thread.Sleep(10)) // 别的程序正占着剪贴板时重试
            {
                if (!OpenClipboard(IntPtr.Zero)) continue;
                try
                {
                    var handle = GetClipboardData(CF_UNICODETEXT);
                    var ptr = handle == IntPtr.Zero ? handle : GlobalLock(handle);
                    if (ptr == IntPtr.Zero) return null;
                    var text = Marshal.PtrToStringUni(ptr);
                    GlobalUnlock(handle);
                    return text != null && text.Length <= MaxRestoreLength ? text : null;
                }
                finally { CloseClipboard(); }
            }
            return null;
        }

        /// <summary>前台窗口铺满整个显示器（全屏游戏、视频）；桌面本身不算</summary>
        private static bool IsForegroundFullScreen()
        {
            var hwnd = Native.GetForegroundWindow();
            if (hwnd == IntPtr.Zero || hwnd == GetShellWindow()) return false;
            var cls = new StringBuilder(64);
            Native.GetClassName(hwnd, cls, cls.Capacity);
            if (cls.ToString() == "Progman" || cls.ToString() == "WorkerW") return false;
            Native.RECT r;
            var info = new MONITORINFO { Size = Marshal.SizeOf(typeof(MONITORINFO)) };
            if (!Native.GetWindowRect(hwnd, out r) || !GetMonitorInfo(MonitorFromWindow(hwnd, Native.MONITOR_DEFAULTTONEAREST), ref info)) return false;
            return r.ToRectangle().Contains(info.Monitor.ToRectangle());
        }

        // ---------- 选中文本与上下文 ----------
        // UI Automation 是跨进程调用，目标程序卡住时会一直等：选中文本最多等 200ms（超时改用 Ctrl+C），段落总预算 300ms
        private const int SelectionTimeoutMs = 200, ParagraphTimeoutMs = 300;
        private const int MaxSelectionLength = 20000, MaxParagraphLength = 5000;
        private const int MaxParentLevels = 5; // 焦点可能在链接、按钮等不支持文本模式的子元素上，向上最多查找的层数

        private sealed class Selection
        {
            public readonly ManualResetEvent Done = new ManualResetEvent(false);
            public string Title = "", Paragraph = "";
            public string Text; // null = 没读到，要走 Ctrl+C
        }

        /// <summary>长按成立时调用（前台仍是目标程序、选区尚在）：记录标题，后台读选中文本与段落</summary>
        private static Selection BeginReadSelection()
        {
            var info = new Selection();
            if (_captureContext)
            {
                var title = new StringBuilder(512);
                Native.GetWindowText(Native.GetForegroundWindow(), title, title.Capacity);
                info.Title = title.ToString();
            }
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try { ReadSelection(info); }
                catch (Exception) { } // 目标程序不支持、元素已失效等都属正常情况
                info.Done.Set();
            });
            return info;
        }

        private static void ReadSelection(Selection info)
        {
            var element = AutomationElement.FocusedElement;
            for (int i = 0; element != null && i < MaxParentLevels; i++, element = TreeWalker.ControlViewWalker.GetParent(element))
            {
                object pattern;
                if (!element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) continue;
                var selection = ((TextPattern)pattern).GetSelection();
                if (selection.Length == 0) return;
                var parts = selection.Select(r => r.GetText(MaxSelectionLength + 1)).Where(t => !string.IsNullOrEmpty(t));
                var text = string.Join("\n", parts).Replace("\uFFFC", ""); // 嵌入对象（图片、控件）的占位符
                if (text.Length <= MaxSelectionLength && text.Trim().Length > 0) info.Text = text;
                if (!_captureContext) return;
                var range = selection[0].Clone();
                range.ExpandToEnclosingUnit(TextUnit.Paragraph);
                info.Paragraph = range.GetText(MaxParagraphLength) ?? "";
                return;
            }
        }

        // ---------- 长按状态机 ----------
        private static IntPtr _hook;
        // 委托必须一直被引用：直接传方法组时临时委托会被 GC 回收，之后系统再调钩子进程就崩了
        private static readonly LowLevelMouseProc HookProc = MouseProc;
        private static readonly object PressLock = new object();
        private static int _pressId;    // 每次按下递增
        private static bool _pressed;
        private static bool _triggered; // 本次按下已触发过取词
        private static Timer _pressTimer;
        private static Native.POINT _downAt;
        private static volatile bool _moved;

        // 低级钩子回调里抛异常会让整个进程退出，之后再也取不到词，所以整体兜住
        private static IntPtr MouseProc(int nCode, IntPtr wParam, IntPtr lParam)
        {
            try { if (nCode >= 0 && HandleMouse(wParam.ToInt32(), lParam)) return new IntPtr(1); }
            catch (Exception e) { Host.EmitError("hook", e); }
            return CallNextHookEx(_hook, nCode, wParam, lParam);
        }

        /// <summary>返回 true 时吞掉这个事件</summary>
        private static bool HandleMouse(int msg, IntPtr lParam)
        {
            if (msg == WM_MOUSEMOVE)
            {
                if (_pressed && !_moved)
                {
                    var p = PointOf(lParam);
                    _moved = Math.Abs(p.X - _downAt.X) > MoveTolerance || Math.Abs(p.Y - _downAt.Y) > MoveTolerance;
                }
                return false;
            }
            bool down = msg == DownMessages[_button];
            if (!down && msg != DownMessages[_button] + 1) return false;
            // 两个侧键共用一个消息：按 mouseData 高位区分
            if (_button >= 3 && (Marshal.ReadInt32(lParam, MOUSE_DATA_OFFSET) >> 16 & 0xFFFF) != _button - 2) return false;
            return down ? OnDown(PointOf(lParam)) : OnUp();
        }

        private static Native.POINT PointOf(IntPtr lParam) { return (Native.POINT)Marshal.PtrToStructure(lParam, typeof(Native.POINT)); }

        private static bool OnDown(Native.POINT at)
        {
            // 前台是全屏程序（游戏、全屏视频）：完全不管，按键原样交给程序
            if (IsForegroundFullScreen()) return false;
            lock (PressLock)
            {
                int id = ++_pressId;
                _pressed = true;
                _triggered = _moved = false;
                _downAt = at;
                if (_pressTimer != null) _pressTimer.Dispose(); // 上一次的松开被系统漏掉时
                _pressTimer = new Timer(_ =>
                {
                    try { OnLongPress(id, at); } // 线程池回调里的异常同样会让进程退出
                    catch (Exception e) { Host.EmitError("capture", e); }
                }, null, _delayMs, Timeout.Infinite);
            }
            return true; // 吞掉按键本身：防止浏览器的中键「自动滚动」等
        }

        private static bool OnUp()
        {
            lock (PressLock)
            {
                _pressed = false;
                // 没见过对应的按下也会走到这（启动时键正按着、系统因钩子超时漏发了按下）
                if (_pressTimer != null) _pressTimer.Dispose();
                _pressTimer = null;
                bool swallow = _triggered;
                _triggered = false;
                return swallow;
            }
        }

        /// <summary>长按成立：读选中文本，上报 captured</summary>
        private static void OnLongPress(int id, Native.POINT at)
        {
            string skip = _moved ? "moved" : IsForegroundFullScreen() ? "fullscreen" : null; // 按住期间移动过，或切到了全屏程序
            lock (PressLock)
            {
                if (id != _pressId || !_pressed || _triggered) return;
                _triggered = skip == null;
            }
            if (skip != null) { Host.Emit("skipped", "reason", skip); return; }

            var info = BeginReadSelection();
            var waited = Stopwatch.StartNew();
            if (info.Done.WaitOne(SelectionTimeoutMs) && info.Text != null)
            {
                Host.Emit("captured", "source", "uia", "text", info.Text, "title", info.Title, "paragraph", info.Paragraph, "x", at.X, "y", at.Y);
                return;
            }
            // 退回复制：剪贴板序号用来判断复制是否成功，原来的文本交给主程序取词后恢复
            uint before = GetClipboardSequenceNumber();
            string previous = ReadClipboardText();
            Native.SendCtrlC();
            var copying = Stopwatch.StartNew();
            while (GetClipboardSequenceNumber() == before)
            {
                // 没复制到东西（没有选中文字）：不弹框，也不翻译剪贴板里原有的内容
                if (copying.ElapsedMilliseconds >= CopyTimeoutMs) { Host.Emit("skipped", "reason", "no-selection"); return; }
                Thread.Sleep(10);
            }
            Thread.Sleep(30); // 目标程序可能分几次写入多种格式
            bool read = info.Done.WaitOne(Math.Max(0, ParagraphTimeoutMs - (int)waited.ElapsedMilliseconds));
            Host.Emit("captured", "source", "clipboard", "previous", previous, "title", info.Title, "paragraph", read ? info.Paragraph : "", "x", at.X, "y", at.Y);
        }

        private static int Main(string[] args)
        {
            // 一次性任务：不听 stdin、不抢互斥体，和正在取词的 helper 互不影响
            if (args.Length == 1 && args[0] == "--refresh-icons") return IconCache.Refresh();

            Host.WatchStdin(null); // 先听 stdin：等互斥体期间主程序也能让本进程退出
            Host.TakeSingleInstance(@"Local\QuickTranslator.Helper.SingleInstance");

            int logPort = 0;
            for (int i = 0; i + 1 < args.Length; i += 2)
            {
                string value = args[i + 1];
                int n;
                bool number = int.TryParse(value, out n);
                if (args[i] == "--button") _button = Array.IndexOf(ButtonNames, value.ToLowerInvariant());
                else if (args[i] == "--delay" && number) _delayMs = Math.Max(100, Math.Min(2000, n));
                else if (args[i] == "--context") _captureContext = value != "0";
                else if (args[i] == "--log-port" && number && n > 0 && n < 65536) logPort = n;
            }
            if (_button < 0) _button = 2;

            using (var module = Process.GetCurrentProcess().MainModule)
                _hook = SetWindowsHookEx(WH_MOUSE_LL, HookProc, GetModuleHandle(module.ModuleName), 0);
            if (_hook == IntPtr.Zero)
            {
                Host.Emit("error", "message", "install-hook-failed " + Marshal.GetLastWin32Error());
                return 1;
            }
            Host.Emit("ready");
            if (logPort > 0) LogServer.Start(logPort);

            Native.MSG msg;
            while (GetMessage(out msg, IntPtr.Zero, 0, 0)) { } // 低级钩子的回调在安装线程的消息循环里执行
            UnhookWindowsHookEx(_hook);
            return 0;
        }
    }

    /// <summary>
    /// 程序更新后让任务栏、开始菜单、桌面换上新图标。Windows 按文件路径缓存图标，
    /// 原地替换 exe 后路径没变，会一直显示旧图标；这里通知系统丢掉缓存重新读取，不重启资源管理器。
    /// </summary>
    internal static class IconCache
    {
        private const string AppName = "quick-translator"; // nsh.json 的 name，也是打包后的 exe 名
        private const int SHCNE_UPDATEITEM = 0x00002000, SHCNE_ASSOCCHANGED = 0x08000000;
        private const uint SHCNF_IDLIST = 0x0000, SHCNF_PATHW = 0x0005, SHCNF_FLUSH = 0x1000;

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern void SHChangeNotify(int eventId, uint flags, string item1, IntPtr item2);

        public static int Refresh()
        {
            try
            {
                var items = RunningExes().Concat(Shortcuts()).ToList();
                // 先逐个通知 exe 和指向它的快捷方式（任务栏固定项按快捷方式缓存），再让系统整体重读图标
                foreach (var path in items) SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW | SHCNF_FLUSH, path, IntPtr.Zero);
                SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST | SHCNF_FLUSH, null, IntPtr.Zero);
                Host.Emit("icons-refreshed", "items", items.Count, "ie4uinit", RunIe4uinit());
                return 0;
            }
            catch (Exception e)
            {
                Host.Emit("error", "message", "icons: " + e.Message);
                return 1;
            }
        }

        private static T Try<T>(Func<T> read, T fallback)
        {
            try { return read(); }
            catch (Exception) { return fallback; }
        }

        private static IEnumerable<string> RunningExes()
        {
            return Process.GetProcessesByName(AppName).Select(p => Try(() => p.MainModule.FileName, null)) // 刚退出或没有权限
                .Where(path => path != null).Distinct(StringComparer.OrdinalIgnoreCase);
        }

        /// <summary>
        /// 开始菜单、桌面、任务栏固定项里指向本程序的快捷方式。.lnk 里的目标路径以 ANSI 或 UTF-16 明文存放：
        /// 去掉 \0 后找 exe 名即可，用户改过快捷方式的名字也认得出
        /// </summary>
        private static IEnumerable<string> Shortcuts()
        {
            var dirs = new[]
            {
                Environment.SpecialFolder.Programs, Environment.SpecialFolder.CommonPrograms,
                Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.CommonDesktopDirectory,
            }.Select(Environment.GetFolderPath).ToList();
            dirs.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"));
            return dirs.SelectMany(dir => Try(() => Directory.GetFiles(dir, "*.lnk"), new string[0]))
                .Where(file => Try(() => Encoding.ASCII.GetString(File.ReadAllBytes(file)).Replace("\0", "")
                    .IndexOf(AppName + ".exe", StringComparison.OrdinalIgnoreCase) >= 0, false));
        }

        /// <summary>系统自带的图标缓存刷新工具；没有或失败不影响上面的通知</summary>
        private static bool RunIe4uinit()
        {
            var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "ie4uinit.exe"), "-show") { UseShellExecute = false, CreateNoWindow = true };
            return Try(() => { using (var p = Process.Start(info)) return p.WaitForExit(5000) && p.ExitCode == 0; }, false);
        }
    }

    /// <summary>
    /// 调试日志的本地只读 HTTP 服务（设置「记录调试日志」打开时由主程序用 --log-port 开启）。
    /// 主程序把日志写在数据目录 logs/debug-日期.log（本进程的工作目录就是数据目录），这里只负责读出来。
    ///   GET /                 说明
    ///   GET /log              当天的日志；?day=2026-12-01 指定日期，?tail=200 最后几行，?grep=cancel 只看含这个词的行
    ///   GET /files            所有日志文件
    /// 安全：只监听 127.0.0.1；Host 头必须是 127.0.0.1 / localhost（防 DNS 重绑定让网页借道读取）；
    /// 只允许 GET；不发跨域头；只读 logs 目录下 debug-YYYY-MM-DD.log 这种文件名。日志本身不含原文和密钥。
    /// </summary>
    internal static class LogServer
    {
        private const int PortTries = 10, MaxHeaderBytes = 16 * 1024;
        private static readonly string Dir = Path.Combine(Environment.CurrentDirectory, "logs");

        public static void Start(int preferredPort) { Host.Background("log-server", () => Run(preferredPort)); }

        private static void Run(int preferredPort)
        {
            TcpListener listener = null;
            string lastError = "";
            // 首选端口往后试几个；都不行（被占用，或落在虚拟网卡整段保留的端口里）就让系统分配一个
            for (int i = 0; i <= PortTries && listener == null; i++)
            {
                int p = i < PortTries ? preferredPort + i : 0;
                if (p >= 65536) continue;
                try
                {
                    var candidate = new TcpListener(IPAddress.Loopback, p);
                    candidate.Start();
                    listener = candidate;
                }
                catch (Exception e) { lastError = e.GetType().Name + ": " + e.Message; }
            }
            if (listener == null)
            {
                Host.Emit("log-server", "ok", false, "message", "no port (" + lastError + ")");
                return;
            }
            int port = ((IPEndPoint)listener.LocalEndpoint).Port;
            try
            {
                Directory.CreateDirectory(Dir);
                File.WriteAllText(Path.Combine(Dir, "log-server.txt"), "http://127.0.0.1:" + port + "/log\n");
            }
            catch (Exception) { }
            Host.Emit("log-server", "ok", true, "port", port);
            for (;;)
            {
                TcpClient client;
                try { client = listener.AcceptTcpClient(); }
                catch (Exception) { return; }
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    try { Handle(client, port); }
                    catch (Exception) { }
                    finally { client.Close(); }
                });
            }
        }

        private static void Handle(TcpClient client, int port)
        {
            client.ReceiveTimeout = client.SendTimeout = 5000;
            var stream = client.GetStream();
            var head = new StringBuilder(); // 请求头，到空行为止
            for (int b; head.Length < MaxHeaderBytes && (b = stream.ReadByte()) >= 0;)
            {
                head.Append((char)b);
                if (b == '\n' && head.Length >= 4 && head.ToString(head.Length - 4, 4) == "\r\n\r\n") break;
            }
            int status = 200;
            var body = Encoding.UTF8.GetBytes(Respond(head.ToString().Split(new[] { "\r\n" }, StringSplitOptions.None), port, ref status));
            var header = Encoding.ASCII.GetBytes("HTTP/1.1 " + status + " " + (HttpStatusCode)status + "\r\n" +
                "Content-Type: text/plain; charset=utf-8\r\nContent-Length: " + body.Length + "\r\n" +
                "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n");
            stream.Write(header, 0, header.Length);
            stream.Write(body, 0, body.Length);
        }

        private static string Respond(string[] lines, int port, ref int status)
        {
            var first = lines[0].Split(' ');
            if (first.Length < 2) { status = 400; return "bad request\n"; }
            var host = (lines.LastOrDefault(l => l.StartsWith("Host:", StringComparison.OrdinalIgnoreCase)) ?? "Host:").Substring(5).Trim().ToLowerInvariant();
            if (host != "127.0.0.1:" + port && host != "localhost:" + port) { status = 403; return "forbidden host\n"; }
            if (first[0] != "GET") { status = 405; return "only GET\n"; }

            var target = first[1].Split(new[] { '?' }, 2);
            var query = (target.Length > 1 ? target[1] : "").Split('&');
            Func<string, string> arg = name => Uri.UnescapeDataString(
                (query.LastOrDefault(p => p.StartsWith(name + "=", StringComparison.OrdinalIgnoreCase)) ?? name + "=").Substring(name.Length + 1).Replace('+', ' '));

            if (target[0] == "/")
                return "Quick Translator debug log\n\n" +
                    "GET /log                 today's log\n" +
                    "GET /log?day=YYYY-MM-DD  another day\n" +
                    "GET /log?tail=200        last N lines\n" +
                    "GET /log?grep=cancel     only lines containing the text\n" +
                    "GET /files               all log files\n";
            if (target[0] == "/files")
            {
                var files = Directory.Exists(Dir) ? new DirectoryInfo(Dir).GetFiles("debug-*.log") : new FileInfo[0];
                return files.Length == 0 ? "(no log files)\n" : string.Concat(files.Select(f =>
                    f.Name + "\t" + f.Length + "\t" + f.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss") + "\n"));
            }
            if (target[0] != "/log") { status = 404; return "not found\n"; }

            var day = arg("day");
            if (day == "") day = DateTime.Now.ToString("yyyy-MM-dd");
            if (!Regex.IsMatch(day, @"^\d{4}-\d{2}-\d{2}\z")) { status = 400; return "day must be YYYY-MM-DD\n"; }
            var file = Path.Combine(Dir, "debug-" + day + ".log");
            if (!File.Exists(file)) { status = 404; return "no log for " + day + "\n"; }
            string text;
            // 主程序随时可能在整文件重写：共享读写打开
            using (var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var reader = new StreamReader(fs, Encoding.UTF8)) text = reader.ReadToEnd();
            var picked = text.Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries)
                .Where(l => l.IndexOf(arg("grep"), StringComparison.OrdinalIgnoreCase) >= 0).ToArray();
            int tail;
            if (int.TryParse(arg("tail"), out tail) && tail > 0) picked = picked.Skip(picked.Length - tail).ToArray();
            return string.Concat(picked.Select(l => l + "\n"));
        }
    }
}
