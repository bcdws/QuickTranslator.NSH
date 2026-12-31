// 滚动截图：选区定下来后关掉冻结画面，回到真实桌面，一边滚动一边抓选区里的画面拼成长图。
//   - 选区外变暗、选区描边，两层都点击穿透；鼠标滚轮照常滚动下面的程序，往下、往上都能接；
//   - 「自动滚动」替用户发滚轮，画面停稳后再滚下一下，到底部自动停；鼠标移出选区就停；
//   - 旁边的预览实时显示拼好的部分；滚得太快接不上时提示往回滚；
//   - Enter 复制，Esc 取消，或用操作条翻译 / 识别文字 / 贴图 / 保存。
// 抓取与拼接在后台线程（Stitcher.cs），本进程的窗口都不抢焦点，并从截图中排除。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace QuickTranslator.Shot
{
    internal sealed class ScrollSession
    {
        public const int MinWidth = 60, MinHeight = 100;
        private const int SettleMs = 120, NoMoveMs = 700, LostMs = 400;

        private readonly Rectangle _region; // 屏幕物理像素
        private readonly Backdrop _dim, _frame;
        private readonly ScrollBarForm _bar;
        private readonly ScrollPreviewForm _preview;
        private readonly Thread _thread;
        private readonly object _gate = new object(); // 保护拼接器和抓取缓冲
        private readonly Stitcher _stitcher;
        private readonly int[] _last, _buf;
        private bool _hasFrame;
        private volatile bool _stop, _paused, _auto;
        private bool _closed;

        // 后台线程的状态
        private readonly Stopwatch _clock = Stopwatch.StartNew();
        private long _movedAt, _lostSince = -1, _wheelAt = -1, _shownAt;
        private int _wheelFrom, _notches = 1, _idle, _travel;
        private string _note; // 自动滚动停下的原因
        private bool _full, _dirty;

        public event Action Closed;

        public ScrollSession(Rectangle region)
        {
            _region = region;
            _stitcher = new Stitcher(region.Width, region.Height);
            _last = new int[region.Width * region.Height];
            _buf = new int[region.Width * region.Height];

            var theme = UiTheme.Resolve();
            float scale = Native.ScaleAt(new Point(region.Right - 1, region.Bottom - 1));
            var screen = SystemInformation.VirtualScreen;
            _dim = new Backdrop(screen, Color.Black, 0.35, region);
            int bw = Math.Max(2, (int)Math.Round(2 * scale));
            _frame = new Backdrop(Rectangle.Inflate(region, bw, bw), OverlayForm.Accent, 1, region);
            _bar = new ScrollBarForm(region, theme, scale);
            _bar.Action += OnAction;
            _preview = new ScrollPreviewForm(region, theme, scale);
            _thread = new Thread(Loop) { IsBackground = true, Name = "scroll-capture" };
        }

        public void Start()
        {
            _dim.Show();
            _frame.Show();
            _bar.Show();
            _preview.Show();
            _bar.BindKeys(true);
            // 被截的窗口切到前台：不支持「滚动非活动窗口」的程序也能滚
            var target = Native.WindowFromPoint(Center());
            if (target != IntPtr.Zero) target = Native.GetAncestor(target, Native.GA_ROOT);
            if (target != IntPtr.Zero) Native.ForceForeground(target);
            _thread.Start();
        }

        private Native.POINT Center() { return new Native.POINT { X = _region.X + _region.Width / 2, Y = _region.Y + _region.Height / 2 }; }

        // ---------- 操作（UI 线程） ----------

        private void OnAction(string id)
        {
            if (_closed) return;
            switch (id)
            {
                case "auto":
                    if (_auto) _auto = false;
                    else
                    {
                        if (!_region.Contains(Cursor.Position)) { var c = Center(); Native.SetCursorPos(c.X, c.Y); }
                        _note = null;
                        _idle = 0;
                        _wheelAt = -1;
                        _notches = 1;
                        _auto = true;
                    }
                    _bar.SetAuto(_auto);
                    _dirty = true;
                    return;
                case "cancel":
                    Program.Emit("{\"event\":\"shot\",\"state\":\"cancel\"}");
                    Close();
                    return;
            }

            _auto = false;
            _bar.SetAuto(false);
            _paused = true;
            Bitmap image;
            lock (_gate)
            {
                Step(); // 点按钮前最后滚的那一下也算上
                image = _hasFrame ? _stitcher.ToBitmap() : null;
            }
            if (image == null) { _paused = false; return; }
            using (image)
            {
                switch (id)
                {
                    case "copy": ImageActions.Copy(image); break;
                    case "save":
                        _bar.BindKeys(false); // 保存对话框要用 Enter / Esc
                        if (ImageActions.Save(_bar, image) == null)
                        {
                            _bar.BindKeys(true); // 取消保存：接着滚
                            _paused = false;
                            return;
                        }
                        break;
                    case "pin": new PinForm(new Bitmap(image), _region.Location, true).Show(); break;
                    case "translate": case "ocr": Program.RecognizeAndSend(image, id, _region); break;
                }
                Program.Emit("{\"event\":\"shot\",\"state\":\"done\",\"action\":\"" + id + "\",\"w\":" + image.Width + ",\"h\":" + image.Height + "}");
            }
            Close();
        }

        public void Close()
        {
            if (_closed) return;
            _closed = true;
            _stop = true;
            _auto = false;
            _bar.BindKeys(false);
            _bar.Dispose();
            _preview.Dispose();
            _frame.Dispose();
            _dim.Dispose();
            var handler = Closed;
            if (handler != null) handler();
        }

        private void Fail(Exception e)
        {
            Program.EmitError("scroll", e);
            Close();
        }

        // ---------- 抓取与拼接（后台线程） ----------

        private void Loop()
        {
            try
            {
                Thread.Sleep(180); // 等冻结画面消失、下面的窗口重绘完
                while (!_stop)
                {
                    if (!_paused)
                    {
                        lock (_gate) { if (!_paused) Step(); }
                        if (_auto) AutoScroll();
                        if (_dirty && _clock.ElapsedMilliseconds - _shownAt >= 80) Publish();
                    }
                    Thread.Sleep(20);
                }
            }
            catch (Exception e) { Post(() => Fail(e)); }
        }

        private void Step()
        {
            Native.CaptureTo(_region, _buf);
            if (_hasFrame && Native.SamePixels(_buf, _last)) return;
            Array.Copy(_buf, _last, _buf.Length);
            _hasFrame = true;
            long now = _clock.ElapsedMilliseconds;
            int before = _stitcher.Height;
            switch (_stitcher.Add(_buf))
            {
                case StitchResult.Lost:
                    if (_lostSince < 0) _lostSince = now;
                    _dirty = true;
                    return;
                case StitchResult.Full:
                    _full = _dirty = true;
                    return;
                case StitchResult.Moved:
                    _travel += _stitcher.LastShift;
                    _movedAt = now;
                    if (!_auto) _note = null;
                    break;
            }
            _lostSince = -1;
            _full = _full && _stitcher.Height == before;
            _dirty = true;
        }

        private void AutoScroll()
        {
            long now = _clock.ElapsedMilliseconds;
            if (!_region.Contains(Cursor.Position)) { StopAuto(null); return; } // 用户把鼠标移开了
            if (_full) { StopAuto(null); return; }
            if (_lostSince >= 0 && now - _lostSince > LostMs) { StopAuto(null); return; }
            if (now - _movedAt < SettleMs || (_wheelAt >= 0 && now - _wheelAt < SettleMs)) return;
            if (_wheelAt >= 0)
            {
                int moved = _travel - _wheelFrom;
                if (moved == 0)
                {
                    if (now - _wheelAt < NoMoveMs) return;
                    if (++_idle >= 2) { StopAuto(_stitcher.Height > _region.Height ? "已滚动到底部" : "这里的内容无法滚动"); return; }
                }
                else
                {
                    _idle = 0;
                    // 每次滚大约半屏，留足重叠
                    int per = Math.Max(1, Math.Abs(moved) / _notches);
                    _notches = Math.Max(1, Math.Min(5, _region.Height / 2 / per));
                }
            }
            _wheelFrom = _travel;
            _wheelAt = now;
            Native.Wheel(-_notches);
        }

        private void StopAuto(string note)
        {
            _auto = false;
            _note = note;
            _dirty = true;
            Post(() => _bar.SetAuto(_auto));
        }

        private void Publish()
        {
            long now = _clock.ElapsedMilliseconds;
            bool lost = _lostSince >= 0 && now - _lostSince > LostMs;
            string text;
            bool warn = false;
            if (_full) { text = "已到长度上限"; warn = true; }
            else if (lost) { text = "滚动太快，请往回滚一点"; warn = true; }
            else if (_auto) text = "正在自动滚动…";
            else text = _note ?? (_stitcher.Height > _region.Height ? "继续滚动，或按 Enter 复制" : "滚动页面，自动拼接");
            Bitmap thumb;
            int height;
            lock (_gate)
            {
                if (!_hasFrame) return;
                thumb = _stitcher.Preview(_preview.ImageWidth, _preview.ImageHeight);
                height = _stitcher.Height;
            }
            // 接不上的提示要等一会儿才显示：没到时间先留着标记
            _dirty = _lostSince >= 0 && !lost;
            _shownAt = now;
            Post(() => _preview.Update(thumb, _region.Width + " × " + height, text, warn));
        }

        private void Post(Action action)
        {
            try { _bar.BeginInvoke((Action)(() => { if (!_closed) action(); })); }
            catch (InvalidOperationException) { } // 窗口已经关了
        }
    }

    // ---------- 窗口 ----------

    /// <summary>不抢焦点、不进任务栏的置顶窗口</summary>
    internal abstract class QuietForm : Form
    {
        protected QuietForm()
        {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            AutoScaleMode = AutoScaleMode.None;
            Text = "Quick Translator 滚动截图";
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= Native.WS_EX_TOOLWINDOW | Native.WS_EX_TOPMOST | Native.WS_EX_NOACTIVATE | Native.WS_EX_LAYERED | ExtraExStyle;
                return cp;
            }
        }

        protected virtual int ExtraExStyle { get { return 0; } }

        protected override void WndProc(ref Message m)
        {
            const int WM_MOUSEACTIVATE = 0x21, MA_NOACTIVATE = 3;
            if (m.Msg == WM_MOUSEACTIVATE) { m.Result = (IntPtr)MA_NOACTIVATE; return; }
            base.WndProc(ref m);
        }
    }

    /// <summary>纯色、中间挖空、点击穿透的一层：选区外的变暗和选区的描边</summary>
    internal sealed class Backdrop : QuietForm
    {
        private readonly Rectangle _bounds;

        public Backdrop(Rectangle bounds, Color color, double opacity, Rectangle hole)
        {
            _bounds = bounds;
            Bounds = bounds;
            BackColor = color;
            Opacity = Math.Min(opacity, 0.99); // 正好为 1 时 WinForms 不设置分层属性，窗口不会显示
            hole.Offset(-bounds.X, -bounds.Y);
            var region = new Region(new Rectangle(Point.Empty, bounds.Size));
            region.Exclude(hole);
            Region = region;
        }

        protected override int ExtraExStyle { get { return Native.WS_EX_TRANSPARENT; } }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            Bounds = _bounds; // 跨不同缩放的屏幕时保持物理像素
        }
    }

    /// <summary>逐像素透明的浮层：内容画在位图上再交给系统合成，圆角和投影才平滑</summary>
    internal abstract class PanelForm : QuietForm
    {
        protected readonly UiTheme Theme;
        protected readonly float Dpi;

        protected PanelForm(UiTheme theme, float scale)
        {
            Theme = theme;
            Dpi = scale;
        }

        protected int S(float v) { return (int)Math.Round(v * Dpi); }

        protected abstract Rectangle Place();
        protected abstract void Draw(Graphics g);

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Native.SetWindowDisplayAffinity(Handle, Native.WDA_EXCLUDEFROMCAPTURE); // 盖在选区上时也不会被截进去
            Render();
        }

        public void Render()
        {
            if (!IsHandleCreated || IsDisposed) return;
            var r = Place();
            using (var bmp = RenderBitmap(r.Size)) Native.SetLayered(Handle, bmp, r.Location);
        }

        internal Bitmap RenderBitmap(Size size)
        {
            var bmp = new Bitmap(size.Width, size.Height, PixelFormat.Format32bppPArgb);
            using (var g = Graphics.FromImage(bmp)) Draw(g);
            return bmp;
        }
    }

    /// <summary>操作条：自动滚动 | 翻译 识别 贴图 保存 | 取消 复制</summary>
    internal sealed class ScrollBarForm : PanelForm
    {
        private static readonly string[][] Items =
        {
            new[] { "auto", "自动滚动" },
            new[] { "|" },
            new[] { "translate", "翻译" }, new[] { "ocr", "识别文字并复制" }, new[] { "pin", "贴到屏幕上" }, new[] { "save", "保存" },
            new[] { "|" },
            new[] { "cancel", "取消  Esc" }, new[] { "copy", "复制  Enter" },
        };

        private readonly Rectangle _bounds; // 屏幕坐标，含投影和提示的位置
        private readonly Rectangle _panel;  // 以下是窗口内坐标
        private readonly bool _tipBelow;
        private readonly Dictionary<string, Rectangle> _buttons = new Dictionary<string, Rectangle>();
        private readonly List<float> _separators = new List<float>();
        private string _hover;
        private bool _autoOn;

        public event Action<string> Action;

        public ScrollBarForm(Rectangle region, UiTheme theme, float scale) : base(theme, scale)
        {
            int bs = S(Ui.ButtonSize), gap = S(Ui.Gap), pad = S(Ui.Pad), sep = S(Ui.SeparatorWidth), margin = S(14), tip = S(40);
            int x = margin + pad;
            foreach (var it in Items)
            {
                if (it[0] == "|") { _separators.Add(x - gap + sep / 2f); x += sep - gap; continue; }
                _buttons[it[0]] = new Rectangle(x, 0, bs, bs);
                x += bs + gap;
            }
            int width = x - gap + pad - margin, height = bs + pad * 2;

            var mon = Screen.FromPoint(new Point(region.Right - 1, region.Bottom - 1)).Bounds;
            int px = Math.Max(mon.Left + S(6), Math.Min(region.Right - width, mon.Right - width - S(6)));
            int py = region.Bottom + S(10);
            _tipBelow = true;
            if (py + height + tip > mon.Bottom) _tipBelow = false;
            if (py + height + S(4) > mon.Bottom)
            {
                py = region.Top - S(10) - height;
                if (py < mon.Top) py = Math.Min(region.Bottom, mon.Bottom) - S(12) - height; // 占满屏幕：放在选区里
            }
            int above = _tipBelow ? margin : tip;
            _panel = new Rectangle(margin, above, width, height);
            foreach (var id in new List<string>(_buttons.Keys))
            {
                var b = _buttons[id];
                b.Y = _panel.Y + pad;
                _buttons[id] = b;
            }
            _bounds = new Rectangle(px - margin, py - above, width + margin * 2, above + height + (_tipBelow ? tip : margin));
            Bounds = _bounds;
        }

        protected override Rectangle Place() { return _bounds; }

        public void SetAuto(bool on)
        {
            if (_autoOn == on) return;
            _autoOn = on;
            Render();
        }

        private static string TipOf(string id, bool auto)
        {
            if (id == "auto" && auto) return "停止自动滚动";
            foreach (var it in Items) if (it[0] == id) return it[1];
            return "";
        }

        protected override void Draw(Graphics g)
        {
            Ui.Panel(g, Theme, _panel, Dpi);
            foreach (float x in _separators) Ui.Separator(g, Theme, x, _panel, Dpi);
            foreach (var b in _buttons)
            {
                bool active = b.Key == "auto" && _autoOn;
                var color = Ui.ButtonBack(g, Theme, b.Value, Dpi, _hover == b.Key ? 1 : 0, active, b.Key == "copy", false, b.Key == "cancel");
                Ui.Icon(g, active ? "pause" : b.Key, b.Value, color, Dpi);
            }
            if (_hover == null) return;
            var tip = TipOf(_hover, _autoOn);
            var size = Ui.TipSize(tip, Dpi);
            var hb = _buttons[_hover];
            int tx = Math.Max(S(6), Math.Min(hb.X + hb.Width / 2 - size.Width / 2, _bounds.Width - size.Width - S(6)));
            int ty = _tipBelow ? _panel.Bottom + S(5) : _panel.Top - S(5) - size.Height;
            Ui.Tip(g, Theme, new Rectangle(new Point(tx, ty), size), tip, Dpi);
        }

        private string HitTest(Point p)
        {
            foreach (var b in _buttons) if (b.Value.Contains(p)) return b.Key;
            return null;
        }

        private void SetHover(string id)
        {
            if (_hover == id) return;
            _hover = id;
            Render();
        }

        protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); SetHover(HitTest(e.Location)); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); SetHover(null); }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            var id = e.Button == MouseButtons.Left ? HitTest(e.Location) : null;
            if (id != null) Fire(id);
        }

        private void Fire(string id)
        {
            var handler = Action;
            if (handler != null) handler(id);
        }

        // 焦点留在被截的程序里：Esc / Enter 用临时的全局热键接
        private const int KeyCancel = 1, KeyCopy = 2;

        public void BindKeys(bool on)
        {
            if (on)
            {
                Native.RegisterHotKey(Handle, KeyCancel, Native.MOD_NOREPEAT, 0x1B);
                Native.RegisterHotKey(Handle, KeyCopy, Native.MOD_NOREPEAT, 0x0D);
            }
            else
            {
                Native.UnregisterHotKey(Handle, KeyCancel);
                Native.UnregisterHotKey(Handle, KeyCopy);
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_HOTKEY) { Fire(m.WParam.ToInt32() == KeyCancel ? "cancel" : "copy"); return; }
            base.WndProc(ref m);
        }
    }

    /// <summary>实时预览：拼好的长图、尺寸和当前状态</summary>
    internal sealed class ScrollPreviewForm : PanelForm
    {
        public readonly int ImageWidth, ImageHeight;
        private readonly Rectangle _region;
        private Bitmap _image;
        private string _size = "", _status = "滚动页面，自动拼接";
        private bool _warn;

        public ScrollPreviewForm(Rectangle region, UiTheme theme, float scale) : base(theme, scale)
        {
            _region = region;
            ImageWidth = S(160);
            ImageHeight = Math.Max(S(120), Math.Min(S(360), region.Height - S(64)));
        }

        protected override int ExtraExStyle { get { return Native.WS_EX_TRANSPARENT; } }

        private int Margin14 { get { return S(14); } }

        protected override Rectangle Place()
        {
            int margin = Margin14, w = ImageWidth + S(16), h = (_image == null ? 0 : _image.Height + S(8)) + S(52);
            var mon = Screen.FromPoint(new Point(_region.X + _region.Width / 2, _region.Y + _region.Height / 2)).Bounds;
            int x = _region.Right + S(10);
            if (x + w > mon.Right) x = _region.Left - S(10) - w;
            if (x < mon.Left) x = _region.Right - S(12) - w; // 左右都放不下：放在选区里
            int y = Math.Max(mon.Top + S(6), Math.Min(_region.Top, mon.Bottom - h - S(6)));
            return new Rectangle(x - margin, y - margin, w + margin * 2, h + margin * 2);
        }

        public void Update(Bitmap image, string size, string status, bool warn)
        {
            if (_image != null) _image.Dispose();
            _image = image;
            _size = size;
            _status = status;
            _warn = warn;
            Render();
        }

        protected override void Draw(Graphics g)
        {
            int margin = Margin14;
            var size = Place().Size;
            var panel = new Rectangle(margin, margin, size.Width - margin * 2, size.Height - margin * 2);
            Ui.Panel(g, Theme, panel, Dpi);
            int y = panel.Y + S(8);
            if (_image != null)
            {
                var r = new Rectangle(panel.X + (panel.Width - _image.Width) / 2, y, _image.Width, _image.Height);
                var state = g.Save();
                g.SmoothingMode = SmoothingMode.AntiAlias;
                using (var path = Ui.Rounded(r, 4 * Dpi))
                {
                    using (var brush = new TextureBrush(_image, WrapMode.Clamp))
                    {
                        brush.TranslateTransform(r.X, r.Y);
                        g.FillPath(brush, path);
                    }
                    using (var pen = new Pen(Theme.Border, Math.Max(1, Dpi))) g.DrawPath(pen, path);
                }
                g.Restore(state);
                y = r.Bottom + S(8);
            }
            Ui.Text(g, _size, new RectangleF(panel.X, y, panel.Width, S(18)), Theme.Foreground, 12 * Dpi);
            Ui.Text(g, _status, new RectangleF(panel.X, y + S(18), panel.Width, S(18)), _warn ? Theme.Destructive : Theme.Muted, 12 * Dpi);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && _image != null) { _image.Dispose(); _image = null; }
            base.Dispose(disposing);
        }
    }
}
