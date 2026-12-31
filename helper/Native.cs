// Win32 声明（两个助手共用）。坐标一律是物理像素：shot.exe 在 Program.Main 里设成 Per-Monitor V2 感知。
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;

namespace QuickTranslator
{
    internal static class Native
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left, Top, Right, Bottom;
            public Rectangle ToRectangle() { return Rectangle.FromLTRB(Left, Top, Right, Bottom); }
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT { public int X, Y; }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSG { public IntPtr hwnd, message, wParam, lParam; public uint time; public POINT pt; }

        public delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc cb, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT r);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, StringBuilder sb, int max);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder sb, int max);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] public static extern int GetWindowLong(IntPtr hwnd, int index);
        [DllImport("user32.dll")] public static extern bool GetLayeredWindowAttributes(IntPtr hwnd, out uint key, out byte alpha, out uint flags);
        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT value, int size);
        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);

        public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        public const int DWMWA_CLOAKED = 14;
        public const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
        public const int WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, WS_EX_TOPMOST = 0x8, WS_EX_LAYERED = 0x80000, WS_EX_NOACTIVATE = 0x08000000;
        public const int LWA_ALPHA = 0x2;

        [DllImport("user32.dll", SetLastError = true)] public static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint vk);
        [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hwnd, int id);
        public const uint MOD_ALT = 1, MOD_CONTROL = 2, MOD_SHIFT = 4, MOD_WIN = 8, MOD_NOREPEAT = 0x4000;
        public const int WM_HOTKEY = 0x0312;

        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] public static extern bool PeekMessage(out MSG msg, IntPtr hwnd, uint min, uint max, uint remove);
        [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
        [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);
        public const uint SRCCOPY = 0x00CC0020, CAPTUREBLT = 0x40000000;

        // ---------- 滚动截图 ----------

        [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT pt);
        [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
        public const uint GA_ROOT = 2;
        /// <summary>窗口照常显示，但不出现在截图里（Windows 10 2004 起）</summary>
        [DllImport("user32.dll")] public static extern bool SetWindowDisplayAffinity(IntPtr hwnd, uint affinity);
        public const uint WDA_EXCLUDEFROMCAPTURE = 0x11;

        [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll")] private static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] private static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
        [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr obj);
        [DllImport("gdi32.dll")] private static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFOHEADER info, uint usage, out IntPtr bits, IntPtr section, uint offset);
        [DllImport("msvcrt.dll", CallingConvention = CallingConvention.Cdecl)] private static extern int memcmp(int[] a, int[] b, UIntPtr count);
        [DllImport("user32.dll", SetLastError = true)] private static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr screen, ref POINT pos, ref SIZE size, IntPtr src, ref POINT srcPos, uint key, ref BLENDFUNCTION blend, uint flags);
        [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(int count, INPUT[] inputs, int size);

        [StructLayout(LayoutKind.Sequential)]
        private struct BITMAPINFOHEADER
        {
            public int Size, Width, Height;
            public short Planes, BitCount;
            public int Compression, SizeImage, XPels, YPels, ClrUsed, ClrImportant;
        }
        [StructLayout(LayoutKind.Sequential)] private struct SIZE { public int W, H; }
        [StructLayout(LayoutKind.Sequential, Pack = 1)] private struct BLENDFUNCTION { public byte Op, Flags, Alpha, Format; }
        [StructLayout(LayoutKind.Sequential)] private struct MOUSEINPUT { public int X, Y, Data; public uint Flags, Time; public IntPtr Extra; }
        [StructLayout(LayoutKind.Sequential)] private struct KEYBDINPUT { public ushort Key, Scan; public uint Flags, Time; public IntPtr Extra; }
        [StructLayout(LayoutKind.Explicit)] private struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT Mouse; [FieldOffset(0)] public KEYBDINPUT Keyboard; }
        [StructLayout(LayoutKind.Sequential)] private struct INPUT { public uint Type; public INPUTUNION U; }

        /// <summary>抓屏幕上的一块到 32 位像素数组（宽 × 高，行间无空隙）</summary>
        public static void CaptureTo(Rectangle r, int[] pixels)
        {
            var info = new BITMAPINFOHEADER { Size = 40, Width = r.Width, Height = -r.Height, Planes = 1, BitCount = 32 };
            var screen = GetDC(IntPtr.Zero);
            var dc = CreateCompatibleDC(screen);
            IntPtr bits;
            var dib = CreateDIBSection(dc, ref info, 0, out bits, IntPtr.Zero, 0);
            try
            {
                if (dib == IntPtr.Zero) throw new OutOfMemoryException("CreateDIBSection");
                var old = SelectObject(dc, dib);
                // 不加 CAPTUREBLT：连续抓取时它会让鼠标指针闪烁，桌面合成下分层窗口本来就在画面里
                BitBlt(dc, 0, 0, r.Width, r.Height, screen, r.X, r.Y, SRCCOPY);
                SelectObject(dc, old);
                Marshal.Copy(bits, pixels, 0, r.Width * r.Height);
            }
            finally
            {
                if (dib != IntPtr.Zero) DeleteObject(dib);
                DeleteDC(dc);
                ReleaseDC(IntPtr.Zero, screen);
            }
        }

        public static bool SamePixels(int[] a, int[] b)
        {
            return a.Length == b.Length && memcmp(a, b, new UIntPtr((ulong)a.Length * 4)) == 0;
        }

        /// <summary>在鼠标当前位置滚动滚轮，notches 为负是往下</summary>
        public static void Wheel(int notches)
        {
            Send(new INPUT { U = new INPUTUNION { Mouse = new MOUSEINPUT { Data = notches * 120, Flags = 0x0800 } } });
        }

        public static void SendCtrlC() { Send(Key(0x11, 0), Key(0x43, 0), Key(0x43, 2), Key(0x11, 2)); }

        /// <param name="flags">0 按下，2 松开</param>
        private static INPUT Key(ushort key, uint flags)
        {
            return new INPUT { Type = 1, U = new INPUTUNION { Keyboard = new KEYBDINPUT { Key = key, Flags = flags } } };
        }

        private static void Send(params INPUT[] inputs) { SendInput(inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))); }

        /// <summary>用带透明度的位图更新分层窗口的内容、位置和大小</summary>
        public static void SetLayered(IntPtr hwnd, Bitmap bitmap, Point location)
        {
            var screen = GetDC(IntPtr.Zero);
            var dc = CreateCompatibleDC(screen);
            var hbmp = bitmap.GetHbitmap(Color.FromArgb(0));
            var old = SelectObject(dc, hbmp);
            try
            {
                var pos = new POINT { X = location.X, Y = location.Y };
                var size = new SIZE { W = bitmap.Width, H = bitmap.Height };
                var src = new POINT();
                var blend = new BLENDFUNCTION { Alpha = 255, Format = 1 }; // AC_SRC_ALPHA
                UpdateLayeredWindow(hwnd, screen, ref pos, ref size, dc, ref src, 0, ref blend, 2);
            }
            finally
            {
                SelectObject(dc, old);
                DeleteObject(hbmp);
                DeleteDC(dc);
                ReleaseDC(IntPtr.Zero, screen);
            }
        }

        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        public static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);

        [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint dpiX, out uint dpiY);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
        public const uint MONITOR_DEFAULTTONEAREST = 2;

        /// <summary>某个屏幕坐标所在显示器的缩放比例（1.0 = 96 DPI）</summary>
        public static float ScaleAt(Point screenPoint)
        {
            try
            {
                var mon = MonitorFromPoint(new POINT { X = screenPoint.X, Y = screenPoint.Y }, MONITOR_DEFAULTTONEAREST);
                uint dx, dy;
                if (mon != IntPtr.Zero && GetDpiForMonitor(mon, 0, out dx, out dy) == 0 && dx > 0) return dx / 96f;
            }
            catch (DllNotFoundException) { }
            catch (EntryPointNotFoundException) { }
            using (var g = Graphics.FromHwnd(IntPtr.Zero)) return g.DpiX / 96f;
        }

        /// <summary>
        /// 把窗口切到前台。后台进程常被系统的前台锁拦下：借道当前前台线程的输入状态（AttachThreadInput）再切。
        /// </summary>
        public static bool ForceForeground(IntPtr hwnd)
        {
            var fg = GetForegroundWindow();
            if (fg == hwnd) return true;
            MSG m;
            PeekMessage(out m, IntPtr.Zero, 0, 0, 0); // 线程池线程没有消息队列，AttachThreadInput 需要先建一个
            uint dummy;
            uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
            uint me = GetCurrentThreadId();
            bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            if (attached) AttachThreadInput(me, fgThread, false);
            return GetForegroundWindow() == hwnd;
        }
    }
}
