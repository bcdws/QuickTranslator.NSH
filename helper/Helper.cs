// Quick Translator 鼠标取词助手（对应旧版 DC.Translator.Core/Bootstrapper.cs 的鼠标钩子部分）。
// NSH 的 TSX 层没有全局鼠标钩子（GlobalShortcut 只覆盖键盘），由本进程负责：
//   1. WH_MOUSE_LL 监听配置键（中键/侧键等，由命令行参数指定）；
//   2. 按住超过 longPressDelay 判定为「取词」长按 → 发送 Ctrl+C 复制选中文本；
//   3. 长按已触发时吞掉松开事件（防误点，对齐旧版 isLongPressHandled）；
//   4. 通过 stdout 行协议通知 NSH 主程序：每行一个 JSON 事件。
// 编译（无需安装任何 SDK，用系统自带 csc）：
//   C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:winexe /out:helper.exe Helper.cs
// 用法：helper.exe --button middle --delay 250 --pipe <stdout 继承>
// 协议：事件行 JSON：{"event":"captured"}（已发 Ctrl+C，剪贴板稍后变化）/ {"event":"quit"}（收到 stdin 关闭或退出）
// 交互：stdin 保持打开；stdin EOF 或收到 "quit" 行时退出（NSH spawn kill 兜底）。
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace QuickTranslator.Helper
{
    internal static class Program
    {
        // ---------- 参数 ----------
        private static int _button;            // 0=左 1=右 2=中 3=侧1 4=侧2（对应旧版 Dtos.MouseButton）
        private static int _delayMs = 250;     // 长按判定毫秒

        // ---------- Win32 ----------
        private const int WH_MOUSE_LL = 14;
        private const int WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202;
        private const int WM_RBUTTONDOWN = 0x0204, WM_RBUTTONUP = 0x0205;
        private const int WM_MBUTTONDOWN = 0x0207, WM_MBUTTONUP = 0x0208;
        private const int WM_XBUTTONDOWN = 0x020B, WM_XBUTTONUP = 0x020C;
        private const int XBUTTON1 = 0x0001, XBUTTON2 = 0x0002;
        private const int MOUSE_DATA_OFFSET = 12; // MSLLHOOKSTRUCT.mouseData 在 lParam 结构中的偏移（pt 8 字节 + padding）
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

        // ---------- 长按状态机（对齐旧版 Bootstrapper.cs:280-380） ----------
        private static IntPtr _hookId = IntPtr.Zero;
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

        private static IntPtr MouseProc(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                int msg = wParam.ToInt32();
                if (IsOurButton(msg, lParam, 0))
                {
                    // 按下：开始长按计时
                    lock (PressLock)
                    {
                        _pressId++;
                        _isButtonPressed = true;
                        _longPressHandled = false;
                        int id = _pressId;
                        _pressTimer = new Timer(_ =>
                        {
                            lock (PressLock)
                            {
                                if (id != _pressId || !_isButtonPressed || _longPressHandled) return;
                                _longPressHandled = true;
                            }
                            // 长按成立：复制选中文本，等剪贴板更新后再通知 NSH 主程序
                            //（SendInput 后目标应用处理 Ctrl+C + 剩贴板变更需要几十毫秒，
                            //  立即读会拿到旧内容；此回调在 ThreadPool 线程，Sleep 无碍钩子）
                            SendCtrlC();
                            Thread.Sleep(150);
                            Emit("{\"event\":\"captured\"}");
                        }, null, Math.Max(100, _delayMs), Timeout.Infinite);
                    }
                    // 吞掉按键本身：防止把中键传给浏览器变成“自动滚动”等
                    return new IntPtr(1);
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
                    timer.Dispose();
                    if (swallow) return new IntPtr(1);
                }
            }
            return CallNextHookEx(_hookId, nCode, wParam, lParam);
        }

        // ---------- stdout 行协议 ----------
        private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);
        private static readonly object OutLock = new object();

        private static void Emit(string line)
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

        // ---------- stdin 监听：EOF/quit 行 → 退出 ----------
        private static void WatchStdin()
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    string line;
                    while ((line = Console.ReadLine()) != null)
                    {
                        if (line.Trim() == "quit") break;
                    }
                }
                catch { }
                Environment.Exit(0);
            });
        }

        private static int Main(string[] args)
        {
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
            }

            // 直接写字节流（Utf8NoBom），不依赖 Console.OutputEncoding；winexe 下无控制台句柄时
            // 设置 OutputEncoding 会抛 IOException，故不做任何控制台编码设置。

            WatchStdin();

            using (var cur = Process.GetCurrentProcess())
            using (var mod = cur.MainModule)
            {
                _hookId = SetWindowsHookEx(WH_MOUSE_LL, MouseProc, GetModuleHandle(mod.ModuleName), 0);
            }
            if (_hookId == IntPtr.Zero)
            {
                Emit("{\"event\":\"error\",\"message\":\"install-hook-failed " + Marshal.GetLastWin32Error() + "\"}");
                return 1;
            }
            Emit("{\"event\":\"ready\"}");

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
}
