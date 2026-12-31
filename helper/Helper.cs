// Quick Translator 鼠标取词助手（对应旧版 DC.Translator.Core/Bootstrapper.cs 的鼠标钩子部分）。
// NSH 的 TSX 层没有全局鼠标钩子（GlobalShortcut 只覆盖键盘），由本进程负责：
//   1. WH_MOUSE_LL 监听配置键（中键/侧键等，由命令行参数指定）；
//   2. 按住超过 longPressDelay 判定为「取词」长按 → 先用 UI Automation（TextPattern.GetSelection）
//      直接读焦点控件的选中文本（不碰剪贴板，200ms 内）；程序不支持 / 没读到再发 Ctrl+C 复制；
//   3. 长按已触发时吞掉松开事件（防误点，对齐旧版 isLongPressHandled）；
//   4. 取词时捕获上下文（对应旧版 ContextCapture.cs）：前台窗口标题/鼠标坐标，
//      UI Automation 同一次读出选中内容所在段落（总预算 300ms）；
//      段落原文带给主程序，句子提取（ExtractSentence）在 TS 侧做。
//   5. 通过 stdout 行协议通知 NSH 主程序：每行一个 JSON 事件。
// 编译（无需安装任何 SDK，用系统自带 csc；UIAutomation 引 GAC 4.0 程序集）：
//   C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:winexe /out:helper.exe Helper.cs \
//     /r:"C:\Windows\Microsoft.NET\assembly\GAC_MSIL\UIAutomationClient\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationClient.dll" \
//     /r:"C:\Windows\Microsoft.NET\assembly\GAC_MSIL\UIAutomationTypes\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationTypes.dll"
// 用法：helper.exe --button middle --delay 250 --pipe <stdout 继承>
// 协议：事件行 JSON：
//   {"event":"captured","source":"uia","text":..,"title":..,"paragraph":..,"x":..,"y":..}  直接读到选中文本
//   {"event":"captured","source":"clipboard","previous":..,"title":..,...}  已复制，文本在剪贴板
//   {"event":"skipped","reason":..} / {"event":"error","message":..} 安装钩子失败或回调异常。
// 交互：stdin 保持打开；stdin EOF 或收到 "quit" 行时退出（NSH spawn kill 兜底）；
//      "focus <URL 编码的窗口标题>" 把主程序刚打开的窗口切到前台，回 {"event":"focus","ok":..}。
// 一次性模式：helper.exe --refresh-icons 通知任务栏等重新读取程序图标后立即退出（见 IconCache），不装钩子。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Automation.Text;

namespace QuickTranslator.Helper
{
    internal static class Program
    {
        // ---------- 参数 ----------
        private static int _button;            // 0=左 1=右 2=中 3=侧1 4=侧2（对应旧版 Dtos.MouseButton）
        private static int _delayMs = 250;     // 长按判定毫秒
        // 记录上下文（--context 0 关闭：不读程序 / 标题 / 段落，对应旧版 EnableContextCapture）
        private static bool _captureContext = true;
        // 调试日志的本地 HTTP 服务端口（--log-port，设置「记录调试日志」打开时才给；0 = 不开）
        private static int _logPort;
        // 按住期间光标移动超过这个距离（拖动、游戏瞄准、鼠标手势）不取词
        private const int MoveTolerance = 10;
        private static POINT _downPt;
        private static volatile bool _moved;
        private const int WM_MOUSEMOVE = 0x0200;

        // ---------- Win32 ----------
        private const int WH_MOUSE_LL = 14;
        private const int WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202;
        private const int WM_RBUTTONDOWN = 0x0204, WM_RBUTTONUP = 0x0205;
        private const int WM_MBUTTONDOWN = 0x0207, WM_MBUTTONUP = 0x0208;
        private const int WM_XBUTTONDOWN = 0x020B, WM_XBUTTONUP = 0x020C;
        private const int XBUTTON1 = 0x0001, XBUTTON2 = 0x0002;
        // MSLLHOOKSTRUCT 布局：POINT pt(8) + DWORD mouseData(4) + DWORD flags(4) + DWORD time(4) + ULONG_PTR extraInfo(8)
        // mouseData 在偏移 8（32 位下 POINT 8 字节无 padding；64 位下同）。
        // 旧值 12 是错的——那里是 flags 字段，导致侧键识别永假（修复「所有键位都触发」排查中发现）。
        private const int MOUSE_DATA_OFFSET = 8;
        private const int INPUT_MOUSE = 0;

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int X, Y; }

        [StructLayout(LayoutKind.Sequential)]
        private struct MSLLHOOKSTRUCT
        {
            public POINT pt;
            public uint mouseData;
            public uint flags;
            public uint time;
            public IntPtr extraInfo;
        }

        private delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll")]
        private static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT
        {
            public uint type;
            public INPUTUNION u;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct INPUTUNION
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT
        {
            public int dx, dy;
            public uint mouseData, dwFlags, time;
            public IntPtr extraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT
        {
            public ushort wVk, wScan;
            public uint dwFlags, time;
            public IntPtr extraInfo;
        }

        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const ushort VK_CONTROL = 0x11, VK_C = 0x43;

        private static void SendCtrlC()
        {
            var input = new INPUT[4];
            input[0].type = INPUT_MOUSE; // 占位，下面逐个填键盘事件
            input[0].u.ki = new KEYBDINPUT { wVk = VK_CONTROL };
            input[1].u.ki = new KEYBDINPUT { wVk = VK_C };
            input[2].u.ki = new KEYBDINPUT { wVk = VK_C, dwFlags = KEYEVENTF_KEYUP };
            input[3].u.ki = new KEYBDINPUT { wVk = VK_CONTROL, dwFlags = KEYEVENTF_KEYUP };
            for (int i = 0; i < input.Length; i++) input[i].type = 1; // INPUT_KEYBOARD
            SendInput((uint)input.Length, input, Marshal.SizeOf(typeof(INPUT)));
        }

        // ---------- 取词上下文捕获（对应旧版 ContextCapture.cs） ----------
        // UI Automation 是跨进程调用，目标程序卡住时会一直等待；总预算 300ms，超时放弃段落
        private const int ParagraphTimeoutMs = 300;
        // 焦点可能在链接、按钮等不支持文本模式的子元素上，向上最多查找的层数
        private const int MaxParentLevels = 5;
        private const int MaxParagraphLength = 5000;

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);


        // ---------- 剪贴板（复制是否成功、取词前的文本） ----------
        private const int CopyTimeoutMs = 500;
        private const int MaxRestoreLength = 200000;
        private const uint CF_UNICODETEXT = 13;

        [DllImport("user32.dll")]
        private static extern uint GetClipboardSequenceNumber();

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool OpenClipboard(IntPtr owner);

        [DllImport("user32.dll")]
        private static extern bool CloseClipboard();

        [DllImport("user32.dll")]
        private static extern bool IsClipboardFormatAvailable(uint format);

        [DllImport("user32.dll")]
        private static extern IntPtr GetClipboardData(uint format);

        [DllImport("kernel32.dll")]
        private static extern IntPtr GlobalLock(IntPtr mem);

        [DllImport("kernel32.dll")]
        private static extern bool GlobalUnlock(IntPtr mem);

        /// <summary>剪贴板里的文本；没有文本、过长或打不开时为 null（不恢复）</summary>
        private static string ReadClipboardText()
        {
            if (!IsClipboardFormatAvailable(CF_UNICODETEXT)) return null;
            for (int attempt = 0; attempt < 5; attempt++)
            {
                if (OpenClipboard(IntPtr.Zero))
                {
                    try
                    {
                        var handle = GetClipboardData(CF_UNICODETEXT);
                        if (handle == IntPtr.Zero) return null;
                        var ptr = GlobalLock(handle);
                        if (ptr == IntPtr.Zero) return null;
                        try
                        {
                            var text = Marshal.PtrToStringUni(ptr);
                            return text != null && text.Length <= MaxRestoreLength ? text : null;
                        }
                        finally { GlobalUnlock(handle); }
                    }
                    catch (Exception) { return null; }
                    finally { CloseClipboard(); }
                }
                Thread.Sleep(10); // 别的程序正占着剪贴板
            }
            return null;
        }

        // ---------- 不取词判断（对应旧版 Bootstrapper 的全屏判断） ----------
        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);

        [DllImport("user32.dll")]
        private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);

        [DllImport("user32.dll")]
        private static extern IntPtr GetShellWindow();

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT { public int Left, Top, Right, Bottom; }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        private const uint MONITOR_DEFAULTTONEAREST = 2;

        /// <summary>前台窗口铺满整个显示器（全屏游戏、视频）；桌面本身不算</summary>
        private static bool IsForegroundFullScreen()
        {
            try
            {
                var hwnd = GetForegroundWindow();
                if (hwnd == IntPtr.Zero || hwnd == GetShellWindow()) return false;
                var cls = new StringBuilder(64);
                GetClassName(hwnd, cls, cls.Capacity);
                var c = cls.ToString();
                if (c == "Progman" || c == "WorkerW") return false;
                RECT r;
                if (!GetWindowRect(hwnd, out r)) return false;
                var info = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
                if (!GetMonitorInfo(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), ref info)) return false;
                var m = info.rcMonitor;
                return r.Left <= m.Left && r.Top <= m.Top && r.Right >= m.Right && r.Bottom >= m.Bottom;
            }
            catch (Exception) { return false; }
        }

        // UI Automation 直接读到的选中文本最长长度（超过就退回 Ctrl+C，由剪贴板拿全文）
        private const int MaxSelectionLength = 20000;
        // 等 UI Automation 读选中文本的时间：读到就不碰剪贴板；超时 / 不支持再发 Ctrl+C
        private const int SelectionTimeoutMs = 200;

        /// <summary>
        /// 用 UI Automation 读焦点控件里的选区：选中文本 + 所在段落。
        /// 选中文本读到时直接用，不必模拟 Ctrl+C（不改剪贴板；终端里 Ctrl+C 是中断，也不会误发）。
        /// </summary>
        private static void ReadSelection(ContextInfo info)
        {
            try
            {
                AutomationElement element = AutomationElement.FocusedElement;
                TreeWalker walker = TreeWalker.ControlViewWalker;
                for (int i = 0; element != null && i < MaxParentLevels; i++)
                {
                    object pattern;
                    if (element.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
                    {
                        TextPatternRange[] selection = ((TextPattern)pattern).GetSelection();
                        if (selection.Length == 0) return;
                        var sb = new StringBuilder();
                        foreach (var r in selection)
                        {
                            var part = r.GetText(MaxSelectionLength + 1);
                            if (string.IsNullOrEmpty(part)) continue;
                            if (sb.Length > 0) sb.Append('\n');
                            sb.Append(part);
                            if (sb.Length > MaxSelectionLength) break;
                        }
                        // 嵌入对象（图片、控件）在文本模式里是 U+FFFC 占位
                        var text = sb.ToString().Replace("￼", "");
                        if (text.Length <= MaxSelectionLength && text.Trim().Length > 0) info.Text = text;
                        if (_captureContext)
                        {
                            TextPatternRange range = selection[0].Clone();
                            range.ExpandToEnclosingUnit(TextUnit.Paragraph);
                            info.Paragraph = range.GetText(MaxParagraphLength) ?? string.Empty;
                        }
                        return;
                    }
                    element = walker.GetParent(element);
                }
            }
            catch (Exception)
            {
                // 目标程序不支持、元素已失效等都属正常情况（对齐旧版：只记调试日志）
            }
        }

        // 选区读取的进行中状态（对应旧版 ContextCapture.Pending）
        private class ContextInfo
        {
            public readonly ManualResetEvent Done = new ManualResetEvent(false);
            public string Title = string.Empty;
            public string Paragraph = string.Empty;
            /// <summary>UI Automation 读到的选中文本；null = 没读到，要走 Ctrl+C</summary>
            public string Text;
            public int X, Y; // 鼠标屏幕坐标（物理像素，对应旧版 Winform.Control.MousePosition）
        }

        /// <summary>
        /// 长按成立时调用（此时前台仍是目标程序、选区尚在）：记录标题/鼠标位置，
        /// 后台用 UI Automation 读选中文本与段落（对齐旧版 Begin）
        /// </summary>
        private static ContextInfo BeginReadSelection(POINT pt)
        {
            var info = new ContextInfo { X = pt.X, Y = pt.Y };
            if (_captureContext)
            {
                try
                {
                    var hwnd = GetForegroundWindow();
                    if (hwnd != IntPtr.Zero)
                    {
                        var title = new StringBuilder(512);
                        GetWindowText(hwnd, title, title.Capacity);
                        info.Title = title.ToString();
                    }
                }
                catch (Exception) { }
            }
            ThreadPool.QueueUserWorkItem(_ =>
            {
                ReadSelection(info);
                info.Done.Set();
            });
            return info;
        }

        // ---------- 系统级单实例互斥 ----------
        // 设置保存会重启 helper：旧进程退出的钩子拆卸与文件锁释放有延迟，新进程可能先起钩子。
        // 双 helper = 双低级鼠标钩子 = 多键位触发（用户反馈 bug 1 的根因之一）。
        // 互斥体让后起者等前一个退出后再装钩子，从根上保证任意时刻至多一个钩子。
        private const string MutexName = @"Local\QuickTranslator.Helper.SingleInstance";

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern Microsoft.Win32.SafeHandles.SafeWaitHandle CreateMutex(IntPtr lpMutexAttributes, bool bInitialOwner, string lpName);

        // ---------- 长按状态机（对齐旧版 Bootstrapper.cs:280-380） ----------
        private static IntPtr _hookId = IntPtr.Zero;
        // 钩子委托必须一直被引用：直接传方法组时编译器生成的临时委托会被 GC 回收，
        // 之后系统再调钩子就落到已回收的委托上，进程以没有调用栈的 NullReferenceException 崩溃
        private static readonly LowLevelMouseProc HookProc = MouseProc;
        // 单实例互斥体：进程退出前一直持有
        private static Mutex _mutex;
        private static readonly object PressLock = new object();
        private static int _pressId;             // 每次按下递增
        private static bool _isButtonPressed;
        private static bool _longPressHandled;   // 本次按下已触发过取词
        private static Timer _pressTimer;

        // 按钮 → WM 消息映射（对齐旧版 GetButtonDownMessage/GetButtonUpMessage）
        private static int DownMessageFor(int button)
        {
            switch (button)
            {
                case 0: return WM_LBUTTONDOWN;
                case 1: return WM_RBUTTONDOWN;
                case 3:
                case 4: return WM_XBUTTONDOWN;
                default: return WM_MBUTTONDOWN;
            }
        }

        private static int UpMessageFor(int button)
        {
            switch (button)
            {
                case 0: return WM_LBUTTONUP;
                case 1: return WM_RBUTTONUP;
                case 3:
                case 4: return WM_XBUTTONUP;
                default: return WM_MBUTTONUP;
            }
        }

        private static bool IsOurButton(int msg, IntPtr lParam, int up)
        {
            int expected = DownMessageFor(_button);
            int paired = UpMessageFor(_button);
            if (msg != (up == 0 ? expected : paired)) return false;
            if (_button == 3 || _button == 4)
            {
                // 两个侧键共用 WM_XBUTTON：按 mouseData 高位区分（对齐旧版 IsConfiguredXButton）
                int mouseData = Marshal.ReadInt32(lParam, MOUSE_DATA_OFFSET);
                int xbutton = ((mouseData >> 16) & 0xFFFF);
                return xbutton == (_button == 3 ? XBUTTON1 : XBUTTON2);
            }
            return true;
        }

        // 低级钩子回调里抛异常会让整个进程退出（钩子随之消失，之后再也取不到词），所以整体兜住
        private static IntPtr MouseProc(int nCode, IntPtr wParam, IntPtr lParam)
        {
            try
            {
                IntPtr handled;
                if (nCode >= 0 && HandleMouse(wParam.ToInt32(), lParam, out handled)) return handled;
            }
            catch (Exception e)
            {
                EmitError("hook", e);
            }
            return CallNextHookEx(_hookId, nCode, wParam, lParam);
        }

        /// <summary>长按成立：读选中文本（UI Automation 优先，读不到再发 Ctrl+C），上报 captured</summary>
        private static void OnLongPress(int id, POINT pt)
        {
            lock (PressLock)
            {
                if (id != _pressId || !_isButtonPressed || _longPressHandled) return;
                _longPressHandled = true;
            }
            // 不取词：按住时移动过、按住期间切到了全屏程序
            string skip = _moved ? "moved" : IsForegroundFullScreen() ? "fullscreen" : null;
            if (skip != null)
            {
                lock (PressLock) _longPressHandled = false;
                Emit("{\"event\":\"skipped\",\"reason\":\"" + skip + "\"}");
                return;
            }
            // 先趁前台还是目标程序记录标题，后台用 UI Automation 读选区
            var info = BeginReadSelection(pt);
            var waited = Stopwatch.StartNew();
            if (info.Done.WaitOne(SelectionTimeoutMs) && info.Text != null)
            {
                // 直接读到了选中文本：不动剪贴板
                Emit("{\"event\":\"captured\",\"source\":\"uia\",\"text\":\"" + JsonEscape(info.Text)
                    + "\",\"title\":\"" + JsonEscape(info.Title) + "\",\"paragraph\":\"" + JsonEscape(info.Paragraph)
                    + "\",\"x\":" + info.X + ",\"y\":" + info.Y + "}");
                return;
            }
            // 退回复制：先记下剪贴板，序号用来判断复制是否成功，文本用来取词后恢复（旧版 ClipboardManager）
            uint seqBefore = GetClipboardSequenceNumber();
            string previous = ReadClipboardText();
            SendCtrlC();
            // 监听剪贴板变化而不是固定等待：变了就继续，最多等 CopyTimeoutMs
            var copyWait = Stopwatch.StartNew();
            while (GetClipboardSequenceNumber() == seqBefore && copyWait.ElapsedMilliseconds < CopyTimeoutMs)
                Thread.Sleep(10);
            if (GetClipboardSequenceNumber() == seqBefore)
            {
                // 没复制到东西（没有选中文字）：不弹框，也不翻译剪贴板里原有的内容
                Emit("{\"event\":\"skipped\",\"reason\":\"no-selection\"}");
                return;
            }
            Thread.Sleep(30); // 目标程序可能分几次写入多种格式
            // 段落读取再等一会儿（总预算 ParagraphTimeoutMs，含前面的等待；超时放弃段落）
            var paragraph = info.Done.WaitOne(Math.Max(0, ParagraphTimeoutMs - (int)waited.ElapsedMilliseconds))
                ? info.Paragraph : "";
            Emit("{\"event\":\"captured\",\"source\":\"clipboard\""
                + (previous != null ? ",\"previous\":\"" + JsonEscape(previous) + "\"" : "")
                + ",\"title\":\""
                + JsonEscape(info.Title) + "\",\"paragraph\":\"" + JsonEscape(paragraph)
                + "\",\"x\":" + info.X + ",\"y\":" + info.Y + "}");
        }

        private static bool HandleMouse(int msg, IntPtr lParam, out IntPtr handled)
        {
            handled = IntPtr.Zero;
            {
                if (msg == WM_MOUSEMOVE && _isButtonPressed && !_moved)
                {
                    var mp = (POINT)Marshal.PtrToStructure(lParam, typeof(POINT));
                    if (Math.Abs(mp.X - _downPt.X) > MoveTolerance || Math.Abs(mp.Y - _downPt.Y) > MoveTolerance) _moved = true;
                }
                if (IsOurButton(msg, lParam, 0))
                {
                    // 前台是全屏程序（游戏、全屏视频）：完全不管，按键原样交给程序。
                    // 以前到长按判定时才跳过，按下这一下已经被吞了，游戏里中键 / 侧键会失灵
                    if (IsForegroundFullScreen()) return false;
                    // 按下：开始长按计时
                    lock (PressLock)
                    {
                        _pressId++;
                        _isButtonPressed = true;
                        _longPressHandled = false;
                        int id = _pressId;
                        var pt = (POINT)Marshal.PtrToStructure(lParam, typeof(POINT)); // 按下位置的屏幕坐标
                        _downPt = pt;
                        _moved = false;
                        if (_pressTimer != null) _pressTimer.Dispose(); // 上一次的松开被系统漏掉时
                        _pressTimer = new Timer(_ =>
                        {
                            // 线程池回调里的异常同样会让进程退出
                            try { OnLongPress(id, pt); }
                            catch (Exception e) { EmitError("capture", e); }
                        }, null, Math.Max(100, _delayMs), Timeout.Infinite);
                    }
                    // 吞掉按键本身：防止把中键传给浏览器变成“自动滚动”等
                    handled = new IntPtr(1);
                    return true;
                }
                if (IsOurButton(msg, lParam, 1))
                {
                    Timer timer;
                    bool swallow;
                    lock (PressLock)
                    {
                        _isButtonPressed = false;
                        timer = _pressTimer;
                        _pressTimer = null;
                        // 长按已触发时吞掉松开：防止右键菜单/粘贴等误触发（对齐旧版行为）
                        swallow = _longPressHandled;
                        _longPressHandled = false;
                    }
                    // 没见过对应的按下也会走到这（helper 启动时键正按着、系统因钩子超时漏发了按下）：
                    // 以前这里直接 Dispose 空引用，异常把 helper 进程带崩，中键从此取不到词
                    if (timer != null) timer.Dispose();
                    if (swallow)
                    {
                        handled = new IntPtr(1);
                        return true;
                    }
                }
            }
            return false;
        }

        // ---------- stdout 行协议 ----------
        private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);
        private static readonly object OutLock = new object();

        // 最小 JSON 字符串转义：引号/反斜杠/控制字符（含 BOM、换行等），足够行协议使用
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
            catch { /* stdout 关闭：宿主已退出，退出循环会兜底 */ }
        }

        private static void EmitError(string where, Exception e)
        {
            Emit("{\"event\":\"error\",\"message\":\"" + JsonEscape(where + ": " + e.GetType().Name + " " + e.Message)
                + "\",\"stack\":\"" + JsonEscape(e.StackTrace ?? "") + "\"}");
        }

        // ---------- 把主程序的窗口切到前台（划词弹框） ----------
        // 主程序在后台，Windows 的前台锁常常不让它激活新开的弹框：弹框没拿到焦点，
        // 「点击外面关闭」（失焦关闭）和 Esc 就时灵时不灵。本进程借道前台线程的输入状态
        //（AttachThreadInput）再 SetForegroundWindow，绕开前台锁。
        private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc proc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        private static extern bool PeekMessage(out NativeMessage msg, IntPtr hwnd, uint min, uint max, uint remove);

        private const int FocusWaitMs = 1500;

        private static IntPtr FindVisibleWindow(string title)
        {
            IntPtr found = IntPtr.Zero;
            var sb = new StringBuilder(256);
            EnumWindows((h, l) =>
            {
                if (!IsWindowVisible(h)) return true;
                sb.Length = 0;
                GetWindowText(h, sb, sb.Capacity);
                if (sb.ToString() != title) return true;
                found = h;
                return false;
            }, IntPtr.Zero);
            return found;
        }

        private static bool ForceForeground(IntPtr hwnd)
        {
            var fg = GetForegroundWindow();
            if (fg == hwnd) return true;
            NativeMessage m;
            PeekMessage(out m, IntPtr.Zero, 0, 0, 0); // 线程池线程没有消息队列，AttachThreadInput 需要先建一个
            uint dummy;
            uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
            uint me = GetCurrentThreadId();
            bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
            try
            {
                BringWindowToTop(hwnd);
                SetForegroundWindow(hwnd);
            }
            finally
            {
                if (attached) AttachThreadInput(me, fgThread, false);
            }
            return GetForegroundWindow() == hwnd;
        }

        /// <summary>等标题为 title 的窗口出现（主程序刚调用打开），再切到前台</summary>
        private static void FocusWindow(string title)
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    var waited = Stopwatch.StartNew();
                    IntPtr hwnd;
                    while ((hwnd = FindVisibleWindow(title)) == IntPtr.Zero && waited.ElapsedMilliseconds < FocusWaitMs)
                        Thread.Sleep(20);
                    bool ok = hwnd != IntPtr.Zero && ForceForeground(hwnd);
                    Emit("{\"event\":\"focus\",\"ok\":" + (ok ? "true" : "false")
                        + ",\"found\":" + (hwnd != IntPtr.Zero ? "true" : "false") + ",\"ms\":" + waited.ElapsedMilliseconds + "}");
                }
                catch (Exception e) { EmitError("focus", e); }
            });
        }

        // ---------- stdin 监听：EOF/quit 行 → 退出；focus <URL 编码的标题> → 窗口切到前台 ----------
        private static void WatchStdin()
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    string line;
                    while ((line = Console.ReadLine()) != null)
                    {
                        var cmd = line.Trim();
                        if (cmd == "quit") break;
                        if (cmd.StartsWith("focus ")) FocusWindow(Uri.UnescapeDataString(cmd.Substring(6)));
                    }
                }
                catch { }
                Environment.Exit(0);
            });
        }

        private static int Main(string[] args)
        {
            // 一次性任务：不听 stdin、不抢互斥体，和正在取词的 helper 互不影响
            if (args.Length == 1 && args[0] == "--refresh-icons") return IconCache.Refresh();

            // 先听 stdin：等互斥体期间主程序也能让本进程退出
            WatchStdin();

            // 单实例互斥：后起者等前一个退出后再装钩子（避免双钩子；见 MutexName 注释）。
            // 以前后起者立即退出：设置变化重启时旧进程还没退干净，新进程就没了，取词随之失效；
            // 开发热重载时也会反复「意外退出 → 重启」。
            _mutex = new Mutex(false, MutexName);
            try
            {
                if (!_mutex.WaitOne(0))
                {
                    Emit("{\"event\":\"waiting\"}");
                    _mutex.WaitOne();
                }
            }
            catch (AbandonedMutexException)
            {
                // 前一个进程被强杀、没来得及释放：互斥体照样归我们
            }
            // 万一还有没兜住的异常：退出前把原因写到 stdout（主程序记日志并重启 helper）
            AppDomain.CurrentDomain.UnhandledException += (s, e) =>
            {
                var ex = e.ExceptionObject as Exception;
                if (ex != null) EmitError("unhandled", ex);
            };

            // 解析参数：--button middle --delay 250
            for (int i = 0; i + 1 < args.Length; i += 2)
            {
                if (args[i] == "--button")
                {
                    string[] names = { "left", "right", "middle", "x1", "x2" };
                    int idx = Array.IndexOf(names, (args[i + 1] ?? "").ToLowerInvariant());
                    _button = idx >= 0 ? idx : 2;
                }
                else if (args[i] == "--delay")
                {
                    int d;
                    if (int.TryParse(args[i + 1], out d)) _delayMs = Math.Max(100, Math.Min(2000, d));
                }
                else if (args[i] == "--context")
                {
                    _captureContext = args[i + 1] != "0";
                }
                else if (args[i] == "--log-port")
                {
                    int p;
                    if (int.TryParse(args[i + 1], out p) && p > 0 && p < 65536) _logPort = p;
                }
            }

            // 直接写字节流（Utf8NoBom），不依赖 Console.OutputEncoding；winexe 下无控制台句柄时
            // 设置 OutputEncoding 会抛 IOException，故不做任何控制台编码设置。

            using (var cur = Process.GetCurrentProcess())
            using (var mod = cur.MainModule)
            {
                _hookId = SetWindowsHookEx(WH_MOUSE_LL, HookProc, GetModuleHandle(mod.ModuleName), 0);
            }
            if (_hookId == IntPtr.Zero)
            {
                Emit("{\"event\":\"error\",\"message\":\"install-hook-failed " + Marshal.GetLastWin32Error() + "\"}");
                return 1;
            }
            Emit("{\"event\":\"ready\"}");
            if (_logPort > 0) LogServer.Start(_logPort);

            // 消息循环：低级钩子回调在安装线程的消息循环里执行
            var idleDeadline = DateTime.UtcNow.AddSeconds(5);
            var msg = new NativeMessage();
            while (GetMessage(out msg, IntPtr.Zero, 0, 0))
            {
                TranslateMessage(ref msg);
                DispatchMessage(ref msg);
            }
            UnhookWindowsHookEx(_hookId);
            return 0;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct NativeMessage { public IntPtr hwnd, message, wParam, lParam; public uint time; public POINT pt; }

        [DllImport("user32.dll")]
        private static extern bool GetMessage(out NativeMessage lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

        [DllImport("user32.dll")]
        private static extern bool TranslateMessage(ref NativeMessage lpMsg);

        [DllImport("user32.dll")]
        private static extern IntPtr DispatchMessage(ref NativeMessage lpMsg);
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

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern void SHChangeNotify(int eventId, uint flags, string item1, IntPtr item2);

        [DllImport("shell32.dll")]
        private static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);

        public static int Refresh()
        {
            try
            {
                var items = RunningExes();
                items.AddRange(Shortcuts());
                // 先逐个通知 exe 和指向它的快捷方式（任务栏固定项按快捷方式缓存），再让系统整体重读图标
                foreach (var path in items) SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW | SHCNF_FLUSH, path, IntPtr.Zero);
                SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST | SHCNF_FLUSH, IntPtr.Zero, IntPtr.Zero);
                bool rebuilt = RunIe4uinit();
                Program.Emit("{\"event\":\"icons-refreshed\",\"items\":" + items.Count
                    + ",\"ie4uinit\":" + (rebuilt ? "true" : "false") + "}");
                return 0;
            }
            catch (Exception e)
            {
                Program.Emit("{\"event\":\"error\",\"message\":\"" + Program.JsonEscape("icons: " + e.Message) + "\"}");
                return 1;
            }
        }

        private static List<string> RunningExes()
        {
            var found = new List<string>();
            foreach (var p in Process.GetProcessesByName(AppName))
            {
                using (p)
                {
                    try
                    {
                        var path = p.MainModule.FileName;
                        if (!found.Contains(path, StringComparer.OrdinalIgnoreCase)) found.Add(path);
                    }
                    catch (Exception) { /* 刚退出或没有权限 */ }
                }
            }
            return found;
        }

        /// <summary>开始菜单、桌面、任务栏固定项里指向本程序的快捷方式</summary>
        private static IEnumerable<string> Shortcuts()
        {
            var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            var dirs = new[]
            {
                Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms),
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
                Path.Combine(appData, @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
            };
            foreach (var dir in dirs)
            {
                string[] files;
                try { files = Directory.GetFiles(dir, "*.lnk"); }
                catch (Exception) { continue; } // 目录不存在
                foreach (var file in files) if (PointsToApp(file)) yield return file;
            }
        }

        // .lnk 里的目标路径以 ANSI 或 UTF-16 明文存放：去掉 \0 后找 exe 名即可，用户改过快捷方式的名字也认得出
        private static bool PointsToApp(string lnk)
        {
            try
            {
                var text = Encoding.ASCII.GetString(File.ReadAllBytes(lnk)).Replace("\0", "");
                return text.IndexOf(AppName + ".exe", StringComparison.OrdinalIgnoreCase) >= 0;
            }
            catch (Exception) { return false; }
        }

        /// <summary>系统自带的图标缓存刷新工具；没有或失败不影响上面的通知</summary>
        private static bool RunIe4uinit()
        {
            try
            {
                var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "ie4uinit.exe"), "-show")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                };
                using (var p = Process.Start(info)) return p.WaitForExit(5000) && p.ExitCode == 0;
            }
            catch (Exception) { return false; }
        }
    }

    /// <summary>
    /// 调试日志的本地只读 HTTP 服务（设置「记录调试日志」打开时由主程序用 --log-port 开启）。
    /// 主程序把日志写在数据目录 logs/debug-日期.log（本进程的工作目录就是数据目录），这里只负责读出来，
    /// 排查问题时直接请求，不用手动找文件、发文件。
    ///   GET /                 说明
    ///   GET /log              当天的日志；?day=2026-12-01 指定日期，?tail=200 最后几行，?grep=cancel 只看含这个词的行
    ///   GET /files            所有日志文件
    /// 安全：只监听 127.0.0.1；Host 头必须是 127.0.0.1 / localhost（防 DNS 重绑定让网页借道读取）；
    /// 只允许 GET；不发跨域头；只读 logs 目录下 debug-YYYY-MM-DD.log 这种文件名。日志本身不含原文和密钥。
    /// 端口被占用时往后试 9 个，再不行由系统分配；实际地址写进 logs/log-server.txt。
    /// </summary>
    internal static class LogServer
    {
        private const int PortTries = 10;
        private const int MaxRequestHeaderBytes = 16 * 1024;

        public static void Start(int preferredPort)
        {
            var thread = new Thread(() => Run(preferredPort)) { IsBackground = true, Name = "log-server" };
            thread.Start();
        }

        private static void Run(int preferredPort)
        {
            System.Net.Sockets.TcpListener listener = null;
            int port = 0;
            string lastError = "";
            // 首选端口往后试 PortTries 个；都不行（被占用，或者落在 VPN / 虚拟网卡整段保留的端口里，
            // netsh 都看不到）就让系统分配一个空闲端口：一定开得起来，实际地址写进 logs/log-server.txt
            for (int i = 0; i <= PortTries; i++)
            {
                int p = i < PortTries ? preferredPort + i : 0;
                if (p >= 65536) continue;
                try
                {
                    var l = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, p);
                    l.Start();
                    listener = l;
                    port = ((System.Net.IPEndPoint)l.LocalEndpoint).Port;
                    break;
                }
                catch (Exception e) { lastError = e.GetType().Name + ": " + e.Message; }
            }
            if (listener == null)
            {
                Program.Emit("{\"event\":\"log-server\",\"ok\":false,\"message\":\"" + Program.JsonEscape(
                    "no port (" + lastError + ")") + "\"}");
                return;
            }
            try
            {
                var dir = System.IO.Path.Combine(Environment.CurrentDirectory, "logs");
                System.IO.Directory.CreateDirectory(dir);
                System.IO.File.WriteAllText(System.IO.Path.Combine(dir, "log-server.txt"),
                    "http://127.0.0.1:" + port + "/log\n");
            }
            catch (Exception) { }
            Program.Emit("{\"event\":\"log-server\",\"ok\":true,\"port\":" + port + "}");
            for (;;)
            {
                System.Net.Sockets.TcpClient client;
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

        private static void Handle(System.Net.Sockets.TcpClient client, int port)
        {
            client.ReceiveTimeout = 5000;
            client.SendTimeout = 5000;
            var stream = client.GetStream();
            // 读请求头（到空行为止）
            var head = new StringBuilder();
            var buf = new byte[1];
            while (head.Length < MaxRequestHeaderBytes)
            {
                int n = stream.Read(buf, 0, 1);
                if (n <= 0) break;
                head.Append((char)buf[0]);
                if (head.Length >= 4 && head.ToString(head.Length - 4, 4) == "\r\n\r\n") break;
            }
            var lines = head.ToString().Split(new[] { "\r\n" }, StringSplitOptions.None);
            var first = lines[0].Split(' ');
            if (first.Length < 2) { Send(stream, 400, "bad request\n"); return; }
            string host = "";
            foreach (var l in lines)
                if (l.StartsWith("Host:", StringComparison.OrdinalIgnoreCase)) host = l.Substring(5).Trim().ToLowerInvariant();
            if (host != "127.0.0.1:" + port && host != "localhost:" + port)
            {
                Send(stream, 403, "forbidden host\n");
                return;
            }
            if (first[0] != "GET") { Send(stream, 405, "only GET\n"); return; }

            var target = first[1];
            var q = target.IndexOf('?');
            var path = q >= 0 ? target.Substring(0, q) : target;
            var query = ParseQuery(q >= 0 ? target.Substring(q + 1) : "");
            var dir = System.IO.Path.Combine(Environment.CurrentDirectory, "logs");

            if (path == "/")
            {
                Send(stream, 200,
                    "Quick Translator debug log\n\n" +
                    "GET /log                 today's log\n" +
                    "GET /log?day=YYYY-MM-DD  another day\n" +
                    "GET /log?tail=200        last N lines\n" +
                    "GET /log?grep=cancel     only lines containing the text\n" +
                    "GET /files               all log files\n");
                return;
            }
            if (path == "/files")
            {
                var sb = new StringBuilder();
                if (System.IO.Directory.Exists(dir))
                    foreach (var f in System.IO.Directory.GetFiles(dir, "debug-*.log"))
                    {
                        var fi = new System.IO.FileInfo(f);
                        sb.Append(fi.Name).Append('\t').Append(fi.Length).Append('\t')
                          .Append(fi.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss")).Append('\n');
                    }
                Send(stream, 200, sb.Length > 0 ? sb.ToString() : "(no log files)\n");
                return;
            }
            if (path == "/log")
            {
                string day;
                if (!query.TryGetValue("day", out day)) day = DateTime.Now.ToString("yyyy-MM-dd");
                if (!System.Text.RegularExpressions.Regex.IsMatch(day, @"^\d{4}-\d{2}-\d{2}$"))
                {
                    Send(stream, 400, "day must be YYYY-MM-DD\n");
                    return;
                }
                var file = System.IO.Path.Combine(dir, "debug-" + day + ".log");
                if (!System.IO.File.Exists(file)) { Send(stream, 404, "no log for " + day + "\n"); return; }
                string text;
                // 主程序随时可能在整文件重写：共享读写打开
                using (var fs = new System.IO.FileStream(file, System.IO.FileMode.Open, System.IO.FileAccess.Read,
                    System.IO.FileShare.ReadWrite | System.IO.FileShare.Delete))
                using (var reader = new System.IO.StreamReader(fs, Encoding.UTF8))
                    text = reader.ReadToEnd();
                var all = text.Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries);
                IEnumerable<string> picked = all;
                string grep;
                if (query.TryGetValue("grep", out grep) && grep.Length > 0)
                    picked = all.Where(l => l.IndexOf(grep, StringComparison.OrdinalIgnoreCase) >= 0);
                string tailText;
                int tail;
                if (query.TryGetValue("tail", out tailText) && int.TryParse(tailText, out tail) && tail > 0)
                {
                    var arr = picked.ToArray();
                    picked = arr.Skip(Math.Max(0, arr.Length - tail));
                }
                var body = string.Join("\n", picked);
                Send(stream, 200, body.Length > 0 ? body + "\n" : "");
                return;
            }
            Send(stream, 404, "not found\n");
        }

        private static Dictionary<string, string> ParseQuery(string qs)
        {
            var d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var part in qs.Split('&'))
            {
                if (part.Length == 0) continue;
                var eq = part.IndexOf('=');
                var k = Uri.UnescapeDataString((eq >= 0 ? part.Substring(0, eq) : part).Replace('+', ' '));
                var v = eq >= 0 ? Uri.UnescapeDataString(part.Substring(eq + 1).Replace('+', ' ')) : "";
                d[k] = v;
            }
            return d;
        }

        private static void Send(System.IO.Stream stream, int status, string body)
        {
            var reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 403 ? "Forbidden"
                : status == 404 ? "Not Found" : status == 405 ? "Method Not Allowed" : "Error";
            var bytes = Encoding.UTF8.GetBytes(body);
            var header = "HTTP/1.1 " + status + " " + reason + "\r\n" +
                "Content-Type: text/plain; charset=utf-8\r\n" +
                "Content-Length: " + bytes.Length + "\r\n" +
                "Cache-Control: no-store\r\n" +
                "X-Content-Type-Options: nosniff\r\n" +
                "Connection: close\r\n\r\n";
            var hb = Encoding.ASCII.GetBytes(header);
            stream.Write(hb, 0, hb.Length);
            stream.Write(bytes, 0, bytes.Length);
            stream.Flush();
        }
    }
}
