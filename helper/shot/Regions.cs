// 自动识别鼠标下的窗口 / 控件（对应 PixPin 的 UiRegionDetector）：
//   - 截图那一刻按 Z 序（从上到下）枚举可见的顶层窗口，边框取 DWM 的实际边界（不含阴影）；
//   - 控件：子窗口（EnumChildWindows）+ UI Automation 的元素边界（后台线程读，读完刷新高亮）；
//   - 「控件」模式取包含鼠标的最小区域，「窗口」模式只取顶层窗口；桌面上取整块屏幕。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

namespace QuickTranslator.Shot
{
    internal sealed class RegionDetector
    {
        private sealed class WinInfo
        {
            public IntPtr Hwnd;
            public Rectangle Rect;
            public uint Pid;
            public List<Rectangle> Children;            // 子窗口（同步读，很快）
            public volatile List<Rectangle> Elements;   // UI Automation 元素（后台读）
            public int Loading;                         // 0 未开始，1 读取中 / 已完成
        }

        private readonly List<WinInfo> _windows = new List<WinInfo>();
        private readonly uint _ownPid = (uint)Process.GetCurrentProcess().Id;

        /// <summary>后台读到某个窗口的控件后触发（在后台线程上）</summary>
        public event Action Updated;

        public RegionDetector()
        {
            var cls = new StringBuilder(64);
            Native.EnumWindows((h, l) =>
            {
                try
                {
                    if (!Native.IsWindowVisible(h) || Native.IsIconic(h)) return true;
                    int cloaked;
                    if (Native.DwmGetWindowAttribute(h, Native.DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;
                    int ex = Native.GetWindowLong(h, Native.GWL_EXSTYLE);
                    if ((ex & Native.WS_EX_TRANSPARENT) != 0) return true; // 点击穿透的浮层（游戏 / 显卡覆盖层等）
                    if ((ex & Native.WS_EX_LAYERED) != 0)
                    {
                        uint key, flags;
                        byte alpha;
                        if (Native.GetLayeredWindowAttributes(h, out key, out alpha, out flags) && (flags & Native.LWA_ALPHA) != 0 && alpha == 0)
                            return true; // 完全透明
                    }
                    cls.Length = 0;
                    Native.GetClassName(h, cls, cls.Capacity);
                    var c = cls.ToString();
                    if (c == "Progman" || c == "WorkerW") return true; // 桌面：落到整块屏幕
                    Native.RECT r;
                    Rectangle rect;
                    if (Native.DwmGetWindowAttribute(h, Native.DWMWA_EXTENDED_FRAME_BOUNDS, out r, 16) == 0) rect = r.ToRectangle();
                    else if (Native.GetWindowRect(h, out r)) rect = r.ToRectangle();
                    else return true;
                    if (rect.Width < 4 || rect.Height < 4) return true;
                    uint pid;
                    Native.GetWindowThreadProcessId(h, out pid);
                    _windows.Add(new WinInfo { Hwnd = h, Rect = rect, Pid = pid });
                }
                catch { }
                return true;
            }, IntPtr.Zero);
        }

        /// <summary>屏幕坐标 p 处应该高亮的区域（屏幕坐标）</summary>
        public Rectangle Find(Point p, bool elementMode)
        {
            WinInfo hit = null;
            foreach (var w in _windows)
            {
                if (w.Rect.Contains(p)) { hit = w; break; }
            }
            if (hit == null) return Screen.FromPoint(p).Bounds;
            var winRect = Rectangle.Intersect(hit.Rect, Screen.FromPoint(p).Bounds);
            if (winRect.IsEmpty) winRect = hit.Rect;
            if (!elementMode) return winRect;

            if (hit.Children == null) hit.Children = ReadChildren(hit.Hwnd);
            if (hit.Pid != _ownPid && Interlocked.Exchange(ref hit.Loading, 1) == 0) LoadElements(hit);

            var best = winRect;
            long bestArea = (long)best.Width * best.Height;
            Consider(hit.Children, p, winRect, ref best, ref bestArea);
            Consider(hit.Elements, p, winRect, ref best, ref bestArea);
            return best;
        }

        private static void Consider(List<Rectangle> rects, Point p, Rectangle clip, ref Rectangle best, ref long bestArea)
        {
            if (rects == null) return;
            foreach (var raw in rects)
            {
                var r = Rectangle.Intersect(raw, clip);
                if (r.Width < 6 || r.Height < 6 || !r.Contains(p)) continue;
                long area = (long)r.Width * r.Height;
                if (area < bestArea)
                {
                    best = r;
                    bestArea = area;
                }
            }
        }

        private static List<Rectangle> ReadChildren(IntPtr hwnd)
        {
            var list = new List<Rectangle>();
            try
            {
                Native.EnumChildWindows(hwnd, (h, l) =>
                {
                    if (list.Count > 2000) return false;
                    Native.RECT r;
                    if (Native.IsWindowVisible(h) && Native.GetWindowRect(h, out r))
                    {
                        var rect = r.ToRectangle();
                        if (rect.Width > 0 && rect.Height > 0) list.Add(rect);
                    }
                    return true;
                }, IntPtr.Zero);
            }
            catch { }
            return list;
        }

        /// <summary>后台读窗口里的 UI Automation 元素（浏览器、WPF、UWP 等没有子窗口的程序靠它识别控件）</summary>
        private void LoadElements(WinInfo win)
        {
            var t = new Thread(() =>
            {
                try
                {
                    var root = AutomationElement.FromHandle(win.Hwnd);
                    var cache = new CacheRequest { AutomationElementMode = AutomationElementMode.None, TreeFilter = Automation.ControlViewCondition };
                    cache.Add(AutomationElement.BoundingRectangleProperty);
                    AutomationElementCollection all;
                    using (cache.Activate()) all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
                    var list = new List<Rectangle>(Math.Min(all.Count, 5000));
                    foreach (AutomationElement el in all)
                    {
                        if (list.Count >= 5000) break;
                        var b = (System.Windows.Rect)el.GetCachedPropertyValue(AutomationElement.BoundingRectangleProperty);
                        if (b.IsEmpty || double.IsInfinity(b.Width) || b.Width < 1 || b.Height < 1) continue;
                        list.Add(new Rectangle((int)Math.Round(b.X), (int)Math.Round(b.Y), (int)Math.Round(b.Width), (int)Math.Round(b.Height)));
                    }
                    win.Elements = list;
                    var handler = Updated;
                    if (handler != null) handler();
                }
                catch { }
            });
            t.IsBackground = true;
            t.SetApartmentState(ApartmentState.MTA);
            t.Start();
        }
    }
}
