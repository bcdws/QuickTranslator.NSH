// 截图界面：冻结的整屏画面上框选、标注，然后复制 / 保存 / 贴图 / 翻译 / 识别文字。
// 一个无边框置顶窗口覆盖整个虚拟桌面（所有屏幕），坐标是物理像素；客户区坐标 = 屏幕坐标 - 虚拟桌面左上角。
// 绘制：变暗的整屏底图 + 选区内原图 + 标注 + 边框 / 手柄 / 尺寸 + 工具栏 + 放大镜；只重绘变化的区域。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Windows.Forms;

namespace QuickTranslator.Shot
{
    internal sealed class OverlayForm : Form
    {
        private enum Phase { Detect, Selected }
        private enum DragKind { None, Pending, Create, Move, Resize, Draw }

        private sealed class Btn
        {
            public string Id, Tip;
            public Rectangle R;
            public bool Disabled;
        }

        internal static readonly Color Accent = Color.FromArgb(24, 144, 255);
        internal static readonly Color[] Palette =
        {
            Color.FromArgb(0xD8, 0x4A, 0x2F), Color.FromArgb(0xF5, 0xB4, 0x00), Color.FromArgb(0x2D, 0xB8, 0x4D),
            Color.FromArgb(0x2F, 0x7B, 0xF5), Color.FromArgb(0x1F, 0x1F, 0x1F), Color.White,
        };
        private const int MagCells = 19; // 放大镜显示 19×19 像素
        private const int L = 1, T = 2, R = 4, B = 8;

        private readonly Rectangle _vs;
        private readonly Bitmap _shot;
        private readonly Bitmap _dim;
        private Bitmap _mosaic;
        private readonly RegionDetector _detector;

        private Phase _phase = Phase.Detect;
        private Rectangle _sel, _hover;
        private bool _elementMode = true, _hex = true;
        private Point _cursor;

        private DragKind _drag;
        private Point _dragStart;
        private Rectangle _selAtStart;
        private int _edges;

        private Tool _tool = Tool.None;
        private int _colorIdx, _sizeIdx = 1;
        private readonly List<Annot> _annots = new List<Annot>(), _redo = new List<Annot>();
        private Annot _current;
        private Rectangle _lastDrawVis;
        private TextBox _textBox;
        private Point _textAt;
        private float _textSize;

        private float _scale = 1f;
        private readonly List<Btn> _buttons = new List<Btn>();
        private Rectangle _barRect, _propRect, _tipRect;
        private Btn _hoverBtn;
        private Rectangle _lastSelVis, _lastMagVis, _lastBarVis;
        private string _flash;
        private readonly Timer _flashTimer = new Timer { Interval = 1200 };
        private readonly UiTheme _theme = UiTheme.Resolve();
        private readonly List<float> _separators = new List<float>(), _propSeparators = new List<float>();
        // 悬停底色淡入淡出（120ms）；系统关了动画时直接到位
        private readonly Dictionary<string, float> _hoverFade = new Dictionary<string, float>();
        private readonly Timer _fadeTimer = new Timer { Interval = 15 };

        public OverlayForm()
        {
            _vs = SystemInformation.VirtualScreen;
            _detector = new RegionDetector(); // 在盖住屏幕之前枚举窗口
            _shot = CaptureScreen(_vs);
            _dim = Clone(_shot);
            using (var g = Graphics.FromImage(_dim))
            using (var b = new SolidBrush(Color.FromArgb(120, 0, 0, 0))) g.FillRectangle(b, 0, 0, _vs.Width, _vs.Height);

            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Bounds = _vs;
            TopMost = true;
            ShowInTaskbar = false;
            KeyPreview = true;
            Text = "Quick Translator 截图";
            BackColor = Color.Black;
            Cursor = Cursors.Cross;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.Opaque, true);
            BufferedGraphicsManager.Current.MaximumBuffer = new Size(_vs.Width + 1, _vs.Height + 1);

            _cursor = ToClient(Cursor.Position);
            UpdateHover();
            _detector.Updated += () =>
            {
                try { BeginInvoke((Action)(() => { if (_phase == Phase.Detect && _drag == DragKind.None) { UpdateHover(); Repaint(); } })); }
                catch { } // 窗口已经关了
            };
            _fadeTimer.Tick += (s, e) => StepFade();
            _flashTimer.Tick += (s, e) => { _flashTimer.Stop(); _flash = null; Repaint(mag: true); };
        }

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= Native.WS_EX_TOOLWINDOW | Native.WS_EX_TOPMOST; // 不进 Alt+Tab
                return cp;
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            Bounds = _vs; // 跨多块不同缩放的屏幕时，确保仍是物理像素的整块虚拟桌面
            Activate();
            Repaint(sel: true, mag: true, bar: true);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            base.OnFormClosed(e);
            _flashTimer.Dispose();
            _fadeTimer.Dispose();
            _shot.Dispose();
            _dim.Dispose();
            if (_mosaic != null) _mosaic.Dispose();
        }

        private static Bitmap CaptureScreen(Rectangle vs)
        {
            using (var raw = new Bitmap(vs.Width, vs.Height, PixelFormat.Format32bppRgb))
            {
                // CAPTUREBLT：分层窗口（半透明、阴影、部分浮窗）也一起截下来
                using (var g = Graphics.FromImage(raw))
                {
                    var screenDc = Native.GetDC(IntPtr.Zero);
                    var dst = g.GetHdc();
                    try { Native.BitBlt(dst, 0, 0, vs.Width, vs.Height, screenDc, vs.Left, vs.Top, Native.SRCCOPY | Native.CAPTUREBLT); }
                    finally
                    {
                        g.ReleaseHdc(dst);
                        Native.ReleaseDC(IntPtr.Zero, screenDc);
                    }
                }
                return Clone(raw);
            }
        }

        private static Bitmap Clone(Bitmap src) { return src.Clone(new Rectangle(Point.Empty, src.Size), PixelFormat.Format32bppPArgb); }

        // ---------- 坐标 ----------

        private Point ToClient(Point screen) { return new Point(screen.X - _vs.X, screen.Y - _vs.Y); }
        private Point ToScreen(Point client) { return new Point(client.X + _vs.X, client.Y + _vs.Y); }

        private Rectangle MonitorAt(Point client)
        {
            var b = Screen.FromPoint(ToScreen(client)).Bounds;
            b.Offset(-_vs.X, -_vs.Y);
            return b;
        }

        private float ScaleAt(Point client) { return Native.ScaleAt(ToScreen(client)); }
        private int S(float v) { return Ui.Px(v, _scale); }

        private Rectangle FromPoints(Point a, Point b)
        {
            var r = Rectangle.FromLTRB(Math.Min(a.X, b.X), Math.Min(a.Y, b.Y), Math.Max(a.X, b.X) + 1, Math.Max(a.Y, b.Y) + 1);
            return Rectangle.Intersect(r, ClientRectangle);
        }

        private static Rectangle U(Rectangle a, Rectangle b)
        {
            if (a.IsEmpty) return b;
            if (b.IsEmpty) return a;
            return Rectangle.Union(a, b);
        }

        private Color CurColor { get { return Palette[_colorIdx]; } }

        private float CurSize(Tool tool)
        {
            var sizes = tool == Tool.Text ? new[] { 16f, 22f, 32f } : tool == Tool.Serial ? new[] { 10f, 13f, 17f }
                : tool == Tool.Marker ? new[] { 10f, 16f, 24f } : tool == Tool.Mosaic ? new[] { 14f, 24f, 40f } : new[] { 2f, 4f, 7f };
            return sizes[_sizeIdx] * _scale;
        }

        private Bitmap Mosaic()
        {
            if (_mosaic == null) _mosaic = AnnotRenderer.Pixelate(_shot, Math.Max(6, S(10)));
            return _mosaic;
        }

        // ---------- 识别区域 ----------

        private void UpdateHover()
        {
            var r = _detector.Find(ToScreen(_cursor), _elementMode);
            r.Offset(-_vs.X, -_vs.Y);
            _hover = Rectangle.Intersect(r, ClientRectangle);
        }

        // ---------- 重绘 ----------

        private Rectangle ActiveRect() { return _phase == Phase.Selected || _drag == DragKind.Create ? _sel : _hover; }

        private bool ShowMagnifier
        {
            get { return _phase == Phase.Detect || _drag == DragKind.Create || _drag == DragKind.Resize || _drag == DragKind.Pending; }
        }

        private bool ShowBar { get { return _phase == Phase.Selected && (_drag == DragKind.None || _drag == DragKind.Draw); } }

        private Rectangle SelVisual()
        {
            var r = ActiveRect();
            if (r.IsEmpty) return Rectangle.Empty;
            int pad = (int)Math.Ceiling(8 * _scale) + 2;
            return U(Rectangle.Inflate(r, pad, pad), LabelRect(r));
        }

        private Rectangle MagVisual()
        {
            return ShowMagnifier ? Rectangle.Inflate(MagRect(), 2, 2) : Rectangle.Empty;
        }

        private Rectangle BarVisual()
        {
            if (!ShowBar) return Rectangle.Empty;
            int shadow = S(Ui.ShadowSize) + S(2) + 2;
            return Rectangle.Inflate(U(U(_barRect, _propRect), _tipRect), shadow, shadow);
        }

        /// <summary>只重绘变化的部分：选区（含边框、手柄、尺寸）、放大镜、工具栏各自比较前后位置</summary>
        private void Repaint(bool sel = false, bool mag = false, bool bar = false)
        {
            var ar = ActiveRect();
            if (!ar.IsEmpty) _scale = ScaleAt(new Point(ar.Right - 1, ar.Bottom - 1));
            if (_phase == Phase.Selected) LayoutBar();
            var s = SelVisual();
            var m = MagVisual();
            var b = BarVisual();
            if (sel || s != _lastSelVis) Invalidate(U(s, _lastSelVis));
            if (mag || m != _lastMagVis) Invalidate(U(m, _lastMagVis));
            if (bar || b != _lastBarVis) Invalidate(U(b, _lastBarVis));
            _lastSelVis = s;
            _lastMagVis = m;
            _lastBarVis = b;
        }

        protected override void OnPaintBackground(PaintEventArgs e) { }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            var clip = e.ClipRectangle;
            g.CompositingMode = CompositingMode.SourceCopy;
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.DrawImage(_dim, clip, clip, GraphicsUnit.Pixel);
            var active = ActiveRect();
            if (!active.IsEmpty)
            {
                var r = Rectangle.Intersect(active, clip);
                if (!r.IsEmpty) g.DrawImage(_shot, r, r, GraphicsUnit.Pixel);
            }
            g.CompositingMode = CompositingMode.SourceOver;

            if (!active.IsEmpty && (_annots.Count > 0 || _current != null))
            {
                var state = g.Save();
                g.SetClip(active, CombineMode.Intersect);
                foreach (var a in _annots) AnnotRenderer.Draw(g, a, Mosaic);
                if (_current != null) AnnotRenderer.Draw(g, _current, Mosaic);
                g.Restore(state);
            }
            g.SmoothingMode = SmoothingMode.None;
            if (!active.IsEmpty) DrawFrame(g, active);
            if (ShowBar) DrawBar(g);
            if (ShowMagnifier) DrawMagnifier(g);
        }

        private void DrawFrame(Graphics g, Rectangle r)
        {
            int bw = Math.Max(1, S(_phase == Phase.Detect && _drag == DragKind.None ? 2 : 1));
            using (var brush = new SolidBrush(Accent))
            {
                g.FillRectangles(brush, new[]
                {
                    new Rectangle(r.X - bw, r.Y - bw, r.Width + bw * 2, bw), new Rectangle(r.X - bw, r.Bottom, r.Width + bw * 2, bw),
                    new Rectangle(r.X - bw, r.Y, bw, r.Height), new Rectangle(r.Right, r.Y, bw, r.Height),
                });
            }
            if (_phase == Phase.Selected)
            {
                foreach (var h in HandleRects(r))
                {
                    g.FillRectangle(Brushes.White, h);
                    using (var pen = new Pen(Accent, Math.Max(1, _scale))) g.DrawRectangle(pen, h.X, h.Y, h.Width - 1, h.Height - 1);
                }
            }
            // 尺寸
            var label = LabelRect(r);
            Ui.FillRounded(g, Color.FromArgb(210, 20, 20, 22), label, S(4));
            Ui.Text(g, r.Width + " × " + r.Height, label, Color.White, 12 * _scale);
        }

        private Rectangle LabelRect(Rectangle r)
        {
            int w = S(86), h = S(22), gap = S(5);
            var mon = MonitorAt(r.Location);
            int y = r.Y - h - gap;
            if (y < mon.Top) y = r.Y + gap; // 选区贴着屏幕顶：放到选区里
            return new Rectangle(Ui.Clamp(r.X, mon.Left, mon.Right - w), y, w, h);
        }

        // 8 个手柄控制的边，与 HandleRects 的顺序一致
        private static readonly int[] HandleEdges = { L | T, T, R | T, L, R, L | B, B, R | B };

        private IEnumerable<Rectangle> HandleRects(Rectangle r)
        {
            int hs = Math.Max(5, S(7)), half = hs / 2;
            foreach (int e in HandleEdges)
            {
                int x = (e & L) != 0 ? r.Left : (e & R) != 0 ? r.Right : r.X + r.Width / 2;
                int y = (e & T) != 0 ? r.Top : (e & B) != 0 ? r.Bottom : r.Y + r.Height / 2;
                yield return new Rectangle(x - half, y - half, hs, hs);
            }
        }

        // ---------- 放大镜 ----------

        private Rectangle MagRect()
        {
            float scale = ScaleAt(_cursor);
            int w = MagCells * Math.Max(5, Ui.Px(8, scale)), h = w + Ui.Px(_phase == Phase.Detect ? 78 : 60, scale), off = Ui.Px(18, scale);
            var mon = MonitorAt(_cursor);
            int x = _cursor.X + off, y = _cursor.Y + off;
            if (x + w > mon.Right) x = _cursor.X - off - w;
            if (y + h > mon.Bottom) y = _cursor.Y - off - h;
            return new Rectangle(Math.Max(mon.Left, x), Math.Max(mon.Top, y), w, h);
        }

        private Color PixelAt(Point p)
        {
            return ClientRectangle.Contains(p) ? Color.FromArgb(255, _shot.GetPixel(p.X, p.Y)) : Color.Black;
        }

        private string ColorText(Color c)
        {
            return _hex ? string.Format("#{0:X2}{1:X2}{2:X2}", c.R, c.G, c.B) : string.Format("RGB({0}, {1}, {2})", c.R, c.G, c.B);
        }

        private void DrawMagnifier(Graphics g)
        {
            float scale = ScaleAt(_cursor);
            var box = MagRect();
            int zoom = box.Width, cell = zoom / MagCells;
            var zoomRect = new Rectangle(box.X, box.Y, zoom, zoom);
            int half = MagCells / 2;
            g.FillRectangle(Brushes.Black, box);
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.DrawImage(_shot, zoomRect, new Rectangle(_cursor.X - half, _cursor.Y - half, MagCells, MagCells), GraphicsUnit.Pixel);
            g.PixelOffsetMode = PixelOffsetMode.Default;
            using (var band = new SolidBrush(Color.FromArgb(70, Accent)))
            {
                g.FillRectangle(band, zoomRect.X, zoomRect.Y + half * cell, zoom, cell);
                g.FillRectangle(band, zoomRect.X + half * cell, zoomRect.Y, cell, zoom);
            }
            var center = new Rectangle(zoomRect.X + half * cell, zoomRect.Y + half * cell, cell, cell);
            g.DrawRectangle(Pens.Black, center.X - 1, center.Y - 1, center.Width + 1, center.Height + 1);
            g.DrawRectangle(Pens.White, center.X, center.Y, center.Width - 1, center.Height - 1);
            g.DrawRectangle(Pens.White, box.X, box.Y, box.Width - 1, box.Height - 1);

            var color = PixelAt(_cursor);
            var screen = ToScreen(_cursor);
            int pad = Ui.Px(6, scale), lineH = Ui.Px(17, scale);
            int y = zoomRect.Bottom + pad / 2;
            using (var font = new Font(AnnotRenderer.FontName, 12 * scale, GraphicsUnit.Pixel))
            using (var small = new Font(AnnotRenderer.FontName, 11 * scale, GraphicsUnit.Pixel))
            using (var dim = new SolidBrush(Color.FromArgb(170, 255, 255, 255)))
            {
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                g.DrawString(string.Format("{0}, {1}", screen.X, screen.Y), font, Brushes.White, box.X + pad, y);
                y += lineH;
                int sw = Ui.Px(11, scale);
                using (var swatch = new SolidBrush(color)) g.FillRectangle(swatch, box.X + pad, y + (lineH - sw) / 2, sw, sw);
                g.DrawRectangle(Pens.White, box.X + pad, y + (lineH - sw) / 2, sw - 1, sw - 1);
                g.DrawString(ColorText(color), font, Brushes.White, box.X + pad + sw + pad / 2, y);
                y += lineH;
                g.DrawString(_flash ?? "C 复制颜色  Shift 切换格式", small, _flash != null ? Brushes.White : dim, box.X + pad, y);
                if (_phase == Phase.Detect)
                {
                    y += lineH;
                    g.DrawString(_elementMode ? "Tab 改为只识别窗口" : "Tab 改为识别控件", small, dim, box.X + pad, y);
                }
            }
        }

        // ---------- 工具栏 ----------

        private static readonly string[][] BarItems =
        {
            new[] { "rect", "矩形" }, new[] { "ellipse", "椭圆" }, new[] { "arrow", "箭头" }, new[] { "pen", "画笔" },
            new[] { "marker", "记号笔" }, new[] { "mosaic", "马赛克" }, new[] { "text", "文字" }, new[] { "serial", "序号" },
            new[] { "|" },
            new[] { "undo", "撤销  Ctrl+Z" }, new[] { "redo", "重做  Ctrl+Y" },
            new[] { "|" },
            new[] { "scroll", "滚动截图  Ctrl+L" }, new[] { "translate", "翻译  Ctrl+T" }, new[] { "ocr", "识别文字并复制  Ctrl+Shift+C" },
            new[] { "pin", "贴到屏幕上  Ctrl+P" }, new[] { "save", "保存  Ctrl+S" },
            new[] { "|" },
            new[] { "cancel", "退出  Esc" }, new[] { "copy", "复制  Enter / 双击" },
        };

        /// <summary>第二排：粗细和颜色，选了工具才显示</summary>
        private static readonly string[][] PropItems =
        {
            new[] { "s0", "细" }, new[] { "s1", "中" }, new[] { "s2", "粗" },
            new[] { "|" },
            new[] { "c0", null }, new[] { "c1", null }, new[] { "c2", null }, new[] { "c3", null }, new[] { "c4", null }, new[] { "c5", null },
        };

        /// <summary>按钮 id 就是工具名；不是工具按钮时为 None</summary>
        private static Tool ToolOf(string id)
        {
            Tool tool;
            return Enum.TryParse(id, true, out tool) ? tool : Tool.None;
        }

        private static int RowWidth(string[][] items, float scale) { return Ui.Row(items, 0, 0, scale, new List<float>(), (it, r) => { }); }

        private void AddButton(string[] item, Rectangle r)
        {
            var btn = new Btn { Id = item[0], Tip = item[1], R = r };
            if (btn.Id == "undo") btn.Disabled = _annots.Count == 0;
            else if (btn.Id == "redo") btn.Disabled = _redo.Count == 0;
            else if (btn.Id == "scroll" && ScrollBlocked != null) { btn.Disabled = true; btn.Tip = ScrollBlocked; }
            _buttons.Add(btn);
        }

        private void LayoutBar()
        {
            _buttons.Clear();
            _barRect = _propRect = _tipRect = Rectangle.Empty;
            if (_sel.IsEmpty) return;
            _scale = ScaleAt(new Point(_sel.Right - 1, _sel.Bottom - 1));
            _separators.Clear();
            _propSeparators.Clear();
            int margin = S(8), space = S(6), width = RowWidth(BarItems, _scale), height = S(Ui.ButtonSize) + S(Ui.Pad) * 2;

            var mon = MonitorAt(new Point(_sel.Right - 1, _sel.Bottom - 1));
            int y = _sel.Bottom + margin;
            bool below = true;
            if (y + height > mon.Bottom)
            {
                y = _sel.Top - margin - height;
                below = false;
                if (y < mon.Top) { y = _sel.Bottom - margin - height; below = true; } // 选区占满屏幕：放在选区里
            }
            _barRect = new Rectangle(Ui.Clamp(_sel.Right - width, mon.Left, mon.Right - width), Ui.Clamp(y, mon.Top, mon.Bottom - height), width, height);
            Ui.Row(BarItems, _barRect.X, _barRect.Y, _scale, _separators, AddButton);

            if (_tool != Tool.None)
            {
                int above = _barRect.Top - space - height, under = _barRect.Bottom + space, py = below ? under : above, pw = RowWidth(PropItems, _scale);
                if (py + height > mon.Bottom || py < mon.Top) py = below ? above : under;
                _propRect = new Rectangle(Ui.Clamp(_barRect.Left, mon.Left, mon.Right - pw), py, pw, height);
                Ui.Row(PropItems, _propRect.X, py, _scale, _propSeparators, AddButton);
            }

            if (_hoverBtn != null) _hoverBtn = _buttons.Find(b => b.Id == _hoverBtn.Id);
            if (_hoverBtn != null && _hoverBtn.Tip != null)
            {
                var size = Ui.TipSize(_hoverBtn.Tip, _scale);
                var hb = _hoverBtn.R;
                var owner = _propRect.Contains(hb) ? _propRect : _barRect;
                int ty = owner.Bottom + space;
                if (ty + size.Height > mon.Bottom || (owner == _barRect && _propRect.Top > _barRect.Top)) ty = owner.Top - space - size.Height;
                _tipRect = new Rectangle(new Point(Ui.Clamp(hb.X + hb.Width / 2 - size.Width / 2, mon.Left, mon.Right - size.Width), ty), size);
            }
        }

        /// <summary>现在不能滚动截图的原因；可以时为 null</summary>
        private string ScrollBlocked
        {
            get
            {
                if (_annots.Count > 0) return "滚动截图不带标注，请先撤销标注";
                if (_sel.Width < ScrollSession.MinWidth || _sel.Height < ScrollSession.MinHeight) return "选区太小，无法滚动截图";
                return null;
            }
        }

        private Btn ButtonAt(Point p)
        {
            return ShowBar ? _buttons.Find(b => b.R.Contains(p)) : null;
        }

        private void StepFade()
        {
            float step = SystemInformation.UIEffectsEnabled ? _fadeTimer.Interval / 120f : 1;
            bool busy = false;
            var target = _hoverBtn == null || _hoverBtn.Disabled ? null : _hoverBtn.Id;
            if (target != null && !_hoverFade.ContainsKey(target)) _hoverFade[target] = 0;
            foreach (var id in new List<string>(_hoverFade.Keys))
            {
                float v = _hoverFade[id] + (id == target ? step : -step);
                if (v <= 0) { _hoverFade.Remove(id); continue; }
                _hoverFade[id] = Math.Min(1, v);
                if (id != target || v < 1) busy = true;
            }
            if (!busy) _fadeTimer.Stop();
            Repaint(bar: true);
        }

        private void DrawBar(Graphics g)
        {
            Ui.Panel(g, _theme, _barRect, _scale);
            foreach (float x in _separators) Ui.Separator(g, _theme, x, _barRect, _scale);
            if (!_propRect.IsEmpty)
            {
                Ui.Panel(g, _theme, _propRect, _scale);
                foreach (float x in _propSeparators) Ui.Separator(g, _theme, x, _propRect, _scale);
            }
            foreach (var b in _buttons)
            {
                float hover;
                _hoverFade.TryGetValue(b.Id, out hover);
                int index = b.Id[1] - '0';
                bool swatch = b.Id.Length == 2 && b.Id[0] == 'c', dot = b.Id.Length == 2 && b.Id[0] == 's';
                bool active = _tool != Tool.None && ToolOf(b.Id) == _tool || dot && index == _sizeIdx;
                var color = Ui.ButtonBack(g, _theme, b.R, _scale, hover, active, b.Id == "copy", b.Disabled, b.Id == "cancel");
                if (swatch) DrawSwatch(g, b.R, index);
                else if (dot) FillCircle(g, color, b.R, new[] { 2.2f, 3.6f, 5.2f }[index] * _scale);
                else Ui.Icon(g, b.Id, b.R, color, _scale);
            }
            if (!_tipRect.IsEmpty && _hoverBtn != null) Ui.Tip(g, _theme, _tipRect, _hoverBtn.Tip, _scale);
        }

        private static void FillCircle(Graphics g, Color color, Rectangle r, float radius)
        {
            float cx = r.X + r.Width / 2f, cy = r.Y + r.Height / 2f;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var b = new SolidBrush(color)) g.FillEllipse(b, cx - radius, cy - radius, radius * 2, radius * 2);
            g.SmoothingMode = SmoothingMode.None;
        }

        private void DrawSwatch(Graphics g, Rectangle r, int idx)
        {
            float cx = r.X + r.Width / 2f, cy = r.Y + r.Height / 2f, rad = 7 * _scale;
            FillCircle(g, Palette[idx], r, rad);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            // 细边让白色、黑色在同色面板上也看得见；选中的再加一圈
            using (var edge = new Pen(Color.FromArgb(60, _theme.Foreground), Math.Max(1, _scale))) g.DrawEllipse(edge, cx - rad, cy - rad, rad * 2, rad * 2);
            if (idx == _colorIdx)
            {
                float ring = rad + 3 * _scale;
                using (var pen = new Pen(_theme.Foreground, 1.6f * _scale)) g.DrawEllipse(pen, cx - ring, cy - ring, ring * 2, ring * 2);
            }
            g.SmoothingMode = SmoothingMode.None;
        }

        private void OnButton(string id)
        {
            var tool = ToolOf(id);
            if (tool != Tool.None)
            {
                CommitText();
                _tool = _tool == tool ? Tool.None : tool;
                Repaint(bar: true);
                return;
            }
            if (id.Length == 2)
            {
                if (id[0] == 's') _sizeIdx = id[1] - '0';
                else _colorIdx = id[1] - '0';
                Repaint(bar: true);
                return;
            }
            switch (id)
            {
                case "undo": MoveLast(_annots, _redo); break;
                case "redo": MoveLast(_redo, _annots); break;
                case "cancel": Cancel(); break;
                case "scroll": StartScroll(); break;
                default: Finish(id); break; // translate / ocr / pin / save / copy
            }
        }

        // ---------- 鼠标 ----------

        private int EdgesAt(Point p)
        {
            if (_sel.IsEmpty) return 0;
            if (_tool != Tool.None)
            {
                // 标注时只有手柄能调大小，选区边上照样能画
                int i = 0;
                foreach (var h in HandleRects(_sel))
                {
                    if (Rectangle.Inflate(h, S(2), S(2)).Contains(p)) return HandleEdges[i];
                    i++;
                }
                return 0;
            }
            int t = Math.Max(4, S(5));
            bool inY = p.Y >= _sel.Top - t && p.Y <= _sel.Bottom + t;
            bool inX = p.X >= _sel.Left - t && p.X <= _sel.Right + t;
            int e = 0;
            if (inY && Math.Abs(p.X - _sel.Left) <= t) e |= L;
            else if (inY && Math.Abs(p.X - _sel.Right) <= t) e |= R;
            if (inX && Math.Abs(p.Y - _sel.Top) <= t) e |= T;
            else if (inX && Math.Abs(p.Y - _sel.Bottom) <= t) e |= B;
            return e;
        }

        private static Cursor CursorForEdges(int e)
        {
            if (e == (L | T) || e == (R | B)) return Cursors.SizeNWSE;
            if (e == (R | T) || e == (L | B)) return Cursors.SizeNESW;
            if ((e & (L | R)) != 0) return Cursors.SizeWE;
            return Cursors.SizeNS;
        }

        private void UpdateCursorShape()
        {
            if (_phase == Phase.Detect || _drag == DragKind.Create) { Cursor = Cursors.Cross; return; }
            if (ButtonAt(_cursor) != null || _barRect.Contains(_cursor) || _propRect.Contains(_cursor)) { Cursor = Cursors.Default; return; }
            int e = _drag == DragKind.Resize ? _edges : EdgesAt(_cursor);
            if (e != 0) { Cursor = CursorForEdges(e); return; }
            if (_sel.Contains(_cursor)) Cursor = _tool == Tool.None ? Cursors.SizeAll : _tool == Tool.Text ? Cursors.IBeam : Cursors.Cross;
            else Cursor = _tool == Tool.None && _annots.Count == 0 ? Cursors.Cross : Cursors.Default;
        }

        private void BeginDrag(DragKind kind, Point at)
        {
            _drag = kind;
            _dragStart = at;
            _selAtStart = _sel;
        }

        /// <summary>放弃选区，回到选区域</summary>
        private void BackToDetect()
        {
            _phase = Phase.Detect;
            _sel = Rectangle.Empty;
            UpdateHover();
        }

        private void AddAnnot(Annot a)
        {
            _annots.Add(a);
            _redo.Clear();
            Invalidate(a.Visual());
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            _cursor = e.Location;
            if (e.Button == MouseButtons.Right) { OnRightClick(); return; }
            if (e.Button != MouseButtons.Left) return;
            if (_textBox != null) { CommitText(); return; }
            if (_phase == Phase.Detect) { BeginDrag(DragKind.Pending, e.Location); return; }
            var btn = ButtonAt(e.Location);
            if (btn != null) { if (!btn.Disabled) OnButton(btn.Id); return; }
            if (_barRect.Contains(e.Location) || _propRect.Contains(e.Location)) return;
            int edges = EdgesAt(e.Location);
            if (edges != 0)
            {
                BeginDrag(DragKind.Resize, e.Location);
                _edges = edges;
                Repaint(bar: true, mag: true);
                return;
            }
            if (_sel.Contains(e.Location))
            {
                if (_tool == Tool.None) BeginDrag(DragKind.Move, e.Location);
                else if (_tool == Tool.Text) StartText(e.Location);
                else
                {
                    var a = new Annot { Kind = _tool, Color = CurColor, Size = CurSize(_tool) };
                    a.Points.Add(e.Location);
                    if (_tool == Tool.Serial)
                    {
                        a.Number = 1 + _annots.FindAll(x => x.Kind == Tool.Serial).Count;
                        AddAnnot(a);
                        Repaint(bar: true);
                        return;
                    }
                    if (a.IsShape) a.Points.Add(e.Location);
                    _current = a;
                    _drag = DragKind.Draw;
                    _lastDrawVis = a.Visual();
                }
                return;
            }
            // 选区外：还没标注时重新选（单击选中鼠标下的区域，拖动画新框）
            if (_tool == Tool.None && _annots.Count == 0)
            {
                BackToDetect();
                BeginDrag(DragKind.Pending, e.Location);
                Repaint(sel: true, mag: true, bar: true);
            }
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            var p = new Point(Ui.Clamp(e.X, 0, ClientSize.Width - 1), Ui.Clamp(e.Y, 0, ClientSize.Height - 1));
            if (p == _cursor && _drag == DragKind.None) return;
            _cursor = p;
            int dx = p.X - _dragStart.X, dy = p.Y - _dragStart.Y;
            switch (_drag)
            {
                case DragKind.Pending:
                case DragKind.Create:
                    if (Math.Abs(dx) > 3 || Math.Abs(dy) > 3) _drag = DragKind.Create;
                    if (_drag == DragKind.Create) _sel = FromPoints(_dragStart, p);
                    Repaint(mag: true);
                    break;
                case DragKind.Move:
                {
                    var r = _selAtStart;
                    r.X = Ui.Clamp(r.X + dx, 0, ClientSize.Width - r.Width);
                    r.Y = Ui.Clamp(r.Y + dy, 0, ClientSize.Height - r.Height);
                    MoveSelection(r);
                    Repaint();
                    break;
                }
                case DragKind.Resize:
                {
                    var s = _selAtStart;
                    int l = s.Left + ((_edges & L) != 0 ? dx : 0), r = s.Right + ((_edges & R) != 0 ? dx : 0);
                    int t = s.Top + ((_edges & T) != 0 ? dy : 0), b = s.Bottom + ((_edges & B) != 0 ? dy : 0);
                    _sel = Rectangle.Intersect(Rectangle.FromLTRB(Math.Min(l, r), Math.Min(t, b), Math.Max(l, r), Math.Max(t, b)), ClientRectangle);
                    _sel.Size = new Size(Math.Max(1, _sel.Width), Math.Max(1, _sel.Height));
                    Repaint(mag: true);
                    break;
                }
                case DragKind.Draw:
                    if (_current.IsShape)
                        _current.Points[1] = (ModifierKeys & Keys.Shift) != 0 ? Constrain(_current.Points[0], p, _current.Kind == Tool.Arrow) : p;
                    else if (_current.Points[_current.Points.Count - 1] != (PointF)p) _current.Points.Add(p);
                    var vis = _current.Visual();
                    Invalidate(U(vis, _lastDrawVis));
                    _lastDrawVis = vis;
                    break;
                default:
                    if (_phase == Phase.Detect)
                    {
                        UpdateHover();
                        Repaint(mag: true);
                    }
                    else
                    {
                        var hb = ButtonAt(p);
                        if (hb != _hoverBtn)
                        {
                            _hoverBtn = hb;
                            _fadeTimer.Start();
                            Repaint(bar: true);
                        }
                    }
                    break;
            }
            UpdateCursorShape();
        }

        /// <summary>移动选区，标注跟着走</summary>
        private void MoveSelection(Rectangle r)
        {
            foreach (var a in _annots) a.Move(r.X - _sel.X, r.Y - _sel.Y);
            _sel = r;
        }

        /// <summary>按住 Shift：矩形 / 椭圆取正方形 / 圆，箭头取 45° 的倍数</summary>
        private static Point Constrain(PointF start, Point p, bool angle)
        {
            float dx = p.X - start.X, dy = p.Y - start.Y;
            if (angle)
            {
                double a = Math.Round(Math.Atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
                double len = Math.Sqrt(dx * dx + dy * dy);
                return new Point((int)Math.Round(start.X + Math.Cos(a) * len), (int)Math.Round(start.Y + Math.Sin(a) * len));
            }
            float m = Math.Max(Math.Abs(dx), Math.Abs(dy));
            return new Point((int)Math.Round(start.X + Math.Sign(dx) * m), (int)Math.Round(start.Y + Math.Sign(dy) * m));
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button != MouseButtons.Left) return;
            switch (_drag)
            {
                case DragKind.Pending:
                case DragKind.Create:
                    if (_drag == DragKind.Pending || _sel.Width < 3 || _sel.Height < 3) _sel = _hover.IsEmpty ? MonitorAt(_cursor) : _hover;
                    _phase = Phase.Selected;
                    break;
                case DragKind.Draw:
                    var box = _current.Box();
                    if (!_current.IsShape || box.Width >= 2 || box.Height >= 2) AddAnnot(_current);
                    else Invalidate(_current.Visual());
                    _current = null;
                    break;
            }
            _drag = DragKind.None;
            Repaint(sel: true, mag: true, bar: true);
            UpdateCursorShape();
        }

        protected override void OnMouseDoubleClick(MouseEventArgs e)
        {
            base.OnMouseDoubleClick(e);
            if (e.Button == MouseButtons.Left && _phase == Phase.Selected && _tool == Tool.None && _sel.Contains(e.Location))
                Finish("copy");
        }

        private void OnRightClick()
        {
            if (_textBox != null) { RemoveTextBox(); return; }
            if (_drag != DragKind.None)
            {
                if (_current != null) Invalidate(_current.Visual());
                _current = null;
                _drag = DragKind.None;
                if (_phase == Phase.Detect) _sel = Rectangle.Empty;
                Repaint(sel: true, mag: true, bar: true);
                return;
            }
            if (_phase == Phase.Selected)
            {
                // 右键：放弃这个选区（连同标注），回到选区域；再右键退出
                _annots.Clear();
                _redo.Clear();
                _tool = Tool.None;
                _hoverBtn = null;
                BackToDetect();
                Repaint(sel: true, mag: true, bar: true);
                Invalidate();
                UpdateCursorShape();
                return;
            }
            Cancel();
        }

        // ---------- 键盘 ----------

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            var key = keyData & Keys.KeyCode;
            bool ctrl = (keyData & Keys.Control) != 0, shift = (keyData & Keys.Shift) != 0, alt = (keyData & Keys.Alt) != 0;

            if (_textBox != null)
            {
                if (key == Keys.Escape) { RemoveTextBox(); return true; }
                if (key == Keys.Enter && ctrl) { CommitText(); return true; }
                return base.ProcessCmdKey(ref msg, keyData);
            }

            if (ctrl)
            {
                var action = key == Keys.C ? (shift ? "ocr" : "copy") : key == Keys.S ? "save" : key == Keys.L ? "scroll" : key == Keys.P ? "pin"
                    : key == Keys.T ? "translate" : key == Keys.Y || key == Keys.Z && shift ? "redo" : key == Keys.Z ? "undo" : null;
                if (action != null)
                {
                    if (_phase == Phase.Selected) OnButton(action);
                    else if (action == "copy") CopyColor();
                    return true;
                }
                if (key == Keys.A) { SelectAll(); return true; }
            }
            switch (key)
            {
                case Keys.Escape: Cancel(); return true;
                case Keys.Enter: if (_phase == Phase.Selected) Finish("copy"); return true;
                case Keys.Tab:
                    _elementMode = !_elementMode;
                    if (_phase == Phase.Detect) UpdateHover();
                    Repaint(mag: true);
                    return true;
                case Keys.ShiftKey:
                    if (ShowMagnifier) { _hex = !_hex; Repaint(mag: true); }
                    return true;
                case Keys.C:
                    if (alt || !ShowMagnifier) break;
                    CopyColor();
                    return true;
                case Keys.Left: case Keys.Right: case Keys.Up: case Keys.Down:
                    OnArrow(key, ctrl, shift);
                    return true;
            }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        private void OnArrow(Keys key, bool ctrl, bool shift)
        {
            int dx = key == Keys.Left ? -1 : key == Keys.Right ? 1 : 0;
            int dy = key == Keys.Up ? -1 : key == Keys.Down ? 1 : 0;
            if (_phase == Phase.Detect || _drag != DragKind.None)
            {
                // 逐像素移动光标（对准放大镜里的像素）
                var screen = Cursor.Position;
                Native.SetCursorPos(screen.X + dx, screen.Y + dy);
                return;
            }
            var r = _sel;
            if (shift || ctrl)
            {
                // Shift 向箭头方向扩大；Ctrl 向箭头方向收缩（对边往里收）
                bool left = shift ? dx < 0 : dx > 0, top = shift ? dy < 0 : dy > 0;
                r = Rectangle.FromLTRB(r.Left + (left ? dx : 0), r.Top + (top ? dy : 0), r.Right + (left ? 0 : dx), r.Bottom + (top ? 0 : dy));
            }
            else r.Offset(dx, dy);
            r = Rectangle.Intersect(r, ClientRectangle);
            if (r.Width < 1 || r.Height < 1) return;
            if (shift || ctrl) _sel = r;
            else MoveSelection(r);
            Repaint();
        }

        private void SelectAll()
        {
            var mon = MonitorAt(_cursor);
            _sel = _sel == mon ? ClientRectangle : mon; // 再按一次：所有屏幕
            _phase = Phase.Selected;
            _drag = DragKind.None;
            Repaint(sel: true, mag: true, bar: true);
            Invalidate();
            UpdateCursorShape();
        }

        private void CopyColor()
        {
            var text = ColorText(PixelAt(_cursor));
            try { Clipboard.SetText(text); _flash = "已复制 " + text; }
            catch { _flash = "复制失败"; }
            _flashTimer.Stop();
            _flashTimer.Start();
            Repaint(mag: true);
        }

        // ---------- 撤销 / 重做 ----------

        private void MoveLast(List<Annot> from, List<Annot> to)
        {
            CommitText();
            if (from.Count == 0) return;
            var a = from[from.Count - 1];
            from.RemoveAt(from.Count - 1);
            to.Add(a);
            Invalidate(a.Visual());
            Repaint(bar: true);
        }

        // ---------- 文字标注（用真的输入框，中文输入法可用） ----------

        private static Color TextBack(Color c) { return AnnotRenderer.IsLight(c) ? Color.FromArgb(45, 45, 48) : Color.White; }

        private void StartText(Point at)
        {
            _textSize = CurSize(Tool.Text);
            _textAt = at;
            _textBox = new TextBox
            {
                Multiline = true,
                AcceptsReturn = true,
                WordWrap = false,
                BorderStyle = BorderStyle.None,
                ScrollBars = ScrollBars.None,
                Font = new Font(AnnotRenderer.FontName, _textSize, GraphicsUnit.Pixel),
                ForeColor = CurColor,
                BackColor = TextBack(CurColor),
                Location = at,
            };
            _textBox.TextChanged += (s, e) => SizeTextBox();
            SizeTextBox();
            Controls.Add(_textBox);
            _textBox.Focus();
        }

        private void SizeTextBox()
        {
            if (_textBox == null) return;
            var text = _textBox.Text;
            if (text.EndsWith("\n") || text.Length == 0) text += "汉";
            var size = TextRenderer.MeasureText(text, _textBox.Font, Size.Empty, TextFormatFlags.NoPadding);
            int w = Math.Max(size.Width + (int)_textSize, (int)(_textSize * 3));
            _textBox.Size = new Size(Math.Min(w, ClientSize.Width - _textAt.X), size.Height + 4);
        }

        private void CommitText()
        {
            if (_textBox == null) return;
            var text = _textBox.Text.Replace("\r\n", "\n").TrimEnd();
            if (text.Length > 0)
            {
                var a = new Annot { Kind = Tool.Text, Color = CurColor, Size = _textSize, Text = text };
                a.Points.Add(new PointF(_textAt.X, _textAt.Y + 1));
                var size = TextRenderer.MeasureText(text, _textBox.Font);
                a.Points.Add(new PointF(_textAt.X + size.Width, _textAt.Y + size.Height));
                AddAnnot(a);
            }
            RemoveTextBox();
        }

        private void RemoveTextBox()
        {
            if (_textBox == null) return;
            var tb = _textBox;
            _textBox = null;
            Invalidate(Rectangle.Inflate(tb.Bounds, 4, 4));
            Controls.Remove(tb);
            tb.Dispose();
            Focus();
            Repaint(bar: true);
        }

        // ---------- 完成 ----------

        /// <summary>选区内的截图（带标注）</summary>
        private Bitmap Compose(bool withAnnotations)
        {
            var img = new Bitmap(_sel.Width, _sel.Height, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(img))
            {
                g.CompositingMode = CompositingMode.SourceCopy;
                g.DrawImage(_shot, new Rectangle(0, 0, _sel.Width, _sel.Height), _sel, GraphicsUnit.Pixel);
                g.CompositingMode = CompositingMode.SourceOver;
                if (withAnnotations && _annots.Count > 0)
                {
                    g.TranslateTransform(-_sel.X, -_sel.Y);
                    foreach (var a in _annots) AnnotRenderer.Draw(g, a, Mosaic);
                }
            }
            return img;
        }

        private void Finish(string action)
        {
            CommitText();
            if (_sel.Width < 1 || _sel.Height < 1) return;
            var screenRect = new Rectangle(ToScreen(_sel.Location), _sel.Size);
            switch (action)
            {
                case "copy":
                    using (var img = Compose(true)) ImageActions.Copy(img);
                    break;
                case "save":
                    using (var img = Compose(true)) if (ImageActions.Save(this, img) == null) return; // 取消保存：回到截图界面
                    break;
                case "pin": new PinForm(Compose(true), screenRect.Location).Show(); break;
                case "translate":
                case "ocr":
                    // 识别用不带标注的原图（标注会挡住文字）
                    using (var raw = Compose(false)) Program.RecognizeAndSend(raw, action, screenRect);
                    break;
            }
            Host.Emit("shot", "state", "done", "action", action, "w", _sel.Width, "h", _sel.Height);
            Close();
        }

        /// <summary>关掉冻结画面，对选区开始滚动截图</summary>
        private void StartScroll()
        {
            CommitText();
            if (ScrollBlocked != null) return;
            var region = new Rectangle(ToScreen(_sel.Location), _sel.Size);
            Close();
            Program.StartScroll(region);
        }

        private void Cancel()
        {
            Host.Emit("shot", "state", "cancel");
            Close();
        }
    }
}
