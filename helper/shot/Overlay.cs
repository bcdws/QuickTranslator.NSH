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
            public string Id;
            public string Tip;
            public Rectangle R;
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
        private Rectangle _sel;
        private Rectangle _hover;
        private bool _elementMode = true;
        private bool _hex = true;
        private Point _cursor;

        private DragKind _drag;
        private Point _dragStart;
        private Rectangle _selAtStart;
        private int _edges;

        private Tool _tool = Tool.None;
        private int _colorIdx;
        private int _sizeIdx = 1;
        private readonly List<Annot> _annots = new List<Annot>();
        private readonly List<Annot> _redo = new List<Annot>();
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
        private static readonly bool HasMdl2 = CheckFont("Segoe MDL2 Assets");

        public OverlayForm()
        {
            _vs = SystemInformation.VirtualScreen;
            _detector = new RegionDetector(); // 在盖住屏幕之前枚举窗口
            _shot = CaptureScreen(_vs);
            _dim = new Bitmap(_vs.Width, _vs.Height, PixelFormat.Format32bppPArgb);
            using (var g = Graphics.FromImage(_dim))
            {
                var all = new Rectangle(0, 0, _vs.Width, _vs.Height);
                g.CompositingMode = CompositingMode.SourceCopy;
                g.DrawImage(_shot, all, all, GraphicsUnit.Pixel);
                g.CompositingMode = CompositingMode.SourceOver;
                using (var b = new SolidBrush(Color.FromArgb(120, 0, 0, 0))) g.FillRectangle(b, all);
            }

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
                catch { }
            };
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
                var shot = new Bitmap(vs.Width, vs.Height, PixelFormat.Format32bppPArgb);
                using (var g = Graphics.FromImage(shot))
                {
                    var all = new Rectangle(0, 0, vs.Width, vs.Height);
                    g.CompositingMode = CompositingMode.SourceCopy;
                    g.DrawImage(raw, all, all, GraphicsUnit.Pixel);
                }
                return shot;
            }
        }

        private static bool CheckFont(string name)
        {
            try { using (var f = new Font(name, 10)) return f.Name == name; }
            catch { return false; }
        }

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
        private int S(float v) { return (int)Math.Round(v * _scale); }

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
            float[] sizes;
            switch (tool)
            {
                case Tool.Text: sizes = new[] { 16f, 22f, 32f }; break;
                case Tool.Serial: sizes = new[] { 10f, 13f, 17f }; break;
                case Tool.Marker: sizes = new[] { 10f, 16f, 24f }; break;
                case Tool.Mosaic: sizes = new[] { 14f, 24f, 40f }; break;
                default: sizes = new[] { 2f, 4f, 7f }; break;
            }
            return sizes[_sizeIdx] * _scale;
        }

        private Bitmap Mosaic()
        {
            if (_mosaic == null) _mosaic = AnnotRenderer.Pixelate(_shot, Math.Max(6, (int)Math.Round(10 * _scale)));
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

        private Rectangle ActiveRect()
        {
            if (_phase == Phase.Selected || _drag == DragKind.Create) return _sel;
            return _hover;
        }

        private bool ShowMagnifier
        {
            get
            {
                if (_drag == DragKind.Create || _drag == DragKind.Resize || _drag == DragKind.Pending) return true;
                return _phase == Phase.Detect;
            }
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
            if (!ShowMagnifier) return Rectangle.Empty;
            var r = MagRect();
            r.Inflate(2, 2);
            return r;
        }

        private Rectangle BarVisual()
        {
            if (!ShowBar) return Rectangle.Empty;
            var r = U(U(_barRect, _propRect), _tipRect);
            r.Inflate(2, 2);
            return r;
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
            int bw = Math.Max(1, (int)Math.Round((_phase == Phase.Detect && _drag == DragKind.None ? 2 : 1) * _scale));
            using (var brush = new SolidBrush(Accent))
            {
                g.FillRectangle(brush, r.X - bw, r.Y - bw, r.Width + bw * 2, bw);
                g.FillRectangle(brush, r.X - bw, r.Bottom, r.Width + bw * 2, bw);
                g.FillRectangle(brush, r.X - bw, r.Y, bw, r.Height);
                g.FillRectangle(brush, r.Right, r.Y, bw, r.Height);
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
            using (var bg = new SolidBrush(Color.FromArgb(210, 20, 20, 22)))
                FillRounded(g, bg, label, S(3));
            using (var font = new Font(AnnotRenderer.FontName, 12 * _scale, GraphicsUnit.Pixel))
            using (var fmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                g.DrawString(r.Width + " × " + r.Height, font, Brushes.White, label, fmt);
            }
        }

        private Rectangle LabelRect(Rectangle r)
        {
            int w = S(86), h = S(22), gap = S(5);
            var mon = MonitorAt(r.Location);
            int y = r.Y - h - gap;
            if (y < mon.Top) y = r.Y + gap; // 选区贴着屏幕顶：放到选区里
            int x = Math.Max(mon.Left, Math.Min(r.X, mon.Right - w));
            return new Rectangle(x, y, w, h);
        }

        private IEnumerable<Rectangle> HandleRects(Rectangle r)
        {
            int hs = Math.Max(5, S(7));
            int half = hs / 2;
            int cx = r.X + r.Width / 2, cy = r.Y + r.Height / 2;
            var pts = new[]
            {
                new Point(r.Left, r.Top), new Point(cx, r.Top), new Point(r.Right, r.Top),
                new Point(r.Left, cy), new Point(r.Right, cy),
                new Point(r.Left, r.Bottom), new Point(cx, r.Bottom), new Point(r.Right, r.Bottom),
            };
            foreach (var p in pts) yield return new Rectangle(p.X - half, p.Y - half, hs, hs);
        }

        private static void FillRounded(Graphics g, Brush brush, Rectangle r, int radius)
        {
            if (radius <= 0) { g.FillRectangle(brush, r); return; }
            using (var path = RoundedPath(r, radius))
            {
                var mode = g.SmoothingMode;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.FillPath(brush, path);
                g.SmoothingMode = mode;
            }
        }

        private static GraphicsPath RoundedPath(Rectangle r, int radius)
        {
            int d = radius * 2;
            var path = new GraphicsPath();
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        // ---------- 放大镜 ----------

        private Rectangle MagRect()
        {
            float scale = ScaleAt(_cursor);
            int cell = Math.Max(5, (int)Math.Round(8 * scale));
            int zoom = cell * MagCells;
            int info = (int)Math.Round(_phase == Phase.Detect ? 78 * scale : 60 * scale);
            int w = zoom, h = zoom + info;
            int off = (int)Math.Round(18 * scale);
            var mon = MonitorAt(_cursor);
            int x = _cursor.X + off, y = _cursor.Y + off;
            if (x + w > mon.Right) x = _cursor.X - off - w;
            if (y + h > mon.Bottom) y = _cursor.Y - off - h;
            x = Math.Max(mon.Left, x);
            y = Math.Max(mon.Top, y);
            return new Rectangle(x, y, w, h);
        }

        private Color PixelAt(Point p)
        {
            if (p.X < 0 || p.Y < 0 || p.X >= _shot.Width || p.Y >= _shot.Height) return Color.Black;
            var c = _shot.GetPixel(p.X, p.Y);
            return Color.FromArgb(255, c.R, c.G, c.B);
        }

        private string ColorText(Color c)
        {
            return _hex ? string.Format("#{0:X2}{1:X2}{2:X2}", c.R, c.G, c.B) : string.Format("RGB({0}, {1}, {2})", c.R, c.G, c.B);
        }

        private void DrawMagnifier(Graphics g)
        {
            float scale = ScaleAt(_cursor);
            int cell = Math.Max(5, (int)Math.Round(8 * scale));
            int zoom = cell * MagCells;
            var box = MagRect();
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
            int pad = (int)Math.Round(6 * scale);
            int lineH = (int)Math.Round(17 * scale);
            int y = zoomRect.Bottom + pad / 2;
            using (var font = new Font(AnnotRenderer.FontName, 12 * scale, GraphicsUnit.Pixel))
            using (var small = new Font(AnnotRenderer.FontName, 11 * scale, GraphicsUnit.Pixel))
            using (var dim = new SolidBrush(Color.FromArgb(170, 255, 255, 255)))
            {
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                g.DrawString(string.Format("{0}, {1}", screen.X, screen.Y), font, Brushes.White, box.X + pad, y);
                y += lineH;
                int sw = (int)Math.Round(11 * scale);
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
            new[] { "translate", "翻译  Ctrl+T" }, new[] { "ocr", "识别文字并复制  Ctrl+Shift+C" },
            new[] { "pin", "贴到屏幕上  Ctrl+P" }, new[] { "save", "保存  Ctrl+S" },
            new[] { "|" },
            new[] { "cancel", "退出  Esc" }, new[] { "copy", "复制  Enter / 双击" },
        };

        private static Tool ToolOf(string id)
        {
            switch (id)
            {
                case "rect": return Tool.Rect;
                case "ellipse": return Tool.Ellipse;
                case "arrow": return Tool.Arrow;
                case "pen": return Tool.Pen;
                case "marker": return Tool.Marker;
                case "mosaic": return Tool.Mosaic;
                case "text": return Tool.Text;
                case "serial": return Tool.Serial;
                default: return Tool.None;
            }
        }

        private void LayoutBar()
        {
            _buttons.Clear();
            _barRect = _propRect = _tipRect = Rectangle.Empty;
            if (_sel.IsEmpty) return;
            _scale = ScaleAt(new Point(_sel.Right - 1, _sel.Bottom - 1));
            int bs = S(30), gap = S(2), pad = S(5), sep = S(9), margin = S(6);

            int width = pad * 2, count = 0;
            foreach (var it in BarItems) { if (it[0] == "|") width += sep; else { width += bs; count++; } }
            width += gap * (count - 1);
            int height = bs + pad * 2;

            var mon = MonitorAt(new Point(_sel.Right - 1, _sel.Bottom - 1));
            int x = _sel.Right - width;
            int y = _sel.Bottom + margin;
            bool below = true;
            if (y + height > mon.Bottom)
            {
                y = _sel.Top - margin - height;
                below = false;
                if (y < mon.Top) { y = _sel.Bottom - margin - height; below = true; } // 选区占满屏幕：放在选区里
            }
            x = Math.Max(mon.Left, Math.Min(x, mon.Right - width));
            y = Math.Max(mon.Top, Math.Min(y, mon.Bottom - height));
            _barRect = new Rectangle(x, y, width, height);

            int cx = x + pad;
            foreach (var it in BarItems)
            {
                if (it[0] == "|") { cx += sep; continue; }
                _buttons.Add(new Btn { Id = it[0], Tip = it[1], R = new Rectangle(cx, y + pad, bs, bs) });
                cx += bs + gap;
            }

            if (_tool != Tool.None)
            {
                int pw = pad * 2 + 3 * bs + 2 * gap + sep + Palette.Length * bs + (Palette.Length - 1) * gap;
                int py = below ? _barRect.Bottom + S(4) : _barRect.Top - S(4) - height;
                if (py + height > mon.Bottom || py < mon.Top) py = below ? _barRect.Top - S(4) - height : _barRect.Bottom + S(4);
                int px = Math.Max(mon.Left, Math.Min(_barRect.Left, mon.Right - pw));
                _propRect = new Rectangle(px, py, pw, height);
                int ix = px + pad;
                for (int i = 0; i < 3; i++) { _buttons.Add(new Btn { Id = "s" + i, Tip = new[] { "细", "中", "粗" }[i], R = new Rectangle(ix, py + pad, bs, bs) }); ix += bs + gap; }
                ix += sep - gap;
                for (int i = 0; i < Palette.Length; i++) { _buttons.Add(new Btn { Id = "c" + i, R = new Rectangle(ix, py + pad, bs, bs) }); ix += bs + gap; }
            }

            if (_hoverBtn != null)
            {
                var hb = _buttons.Find(b => b.Id == _hoverBtn.Id);
                _hoverBtn = hb;
                if (hb != null && !string.IsNullOrEmpty(hb.Tip))
                {
                    using (var font = new Font(AnnotRenderer.FontName, 12 * _scale, GraphicsUnit.Pixel))
                    {
                        var size = TextRenderer.MeasureText(hb.Tip, font);
                        int tw = size.Width + S(12), th = S(24);
                        var owner = _propRect.Contains(hb.R) ? _propRect : _barRect;
                        int ty = owner.Bottom + S(4);
                        if (ty + th > mon.Bottom || (owner == _barRect && !_propRect.IsEmpty && _propRect.Top > _barRect.Top)) ty = owner.Top - S(4) - th;
                        int tx = Math.Max(mon.Left, Math.Min(hb.R.X + hb.R.Width / 2 - tw / 2, mon.Right - tw));
                        _tipRect = new Rectangle(tx, ty, tw, th);
                    }
                }
            }
        }

        private Btn ButtonAt(Point p)
        {
            if (!ShowBar) return null;
            foreach (var b in _buttons) if (b.R.Contains(p)) return b;
            return null;
        }

        private void DrawBar(Graphics g)
        {
            using (var bg = new SolidBrush(Color.FromArgb(246, 32, 32, 34)))
            {
                FillRounded(g, bg, _barRect, S(6));
                if (!_propRect.IsEmpty) FillRounded(g, bg, _propRect, S(6));
            }
            var fg = Color.FromArgb(232, 232, 232);
            foreach (var b in _buttons)
            {
                bool active = ToolOf(b.Id) == _tool && _tool != Tool.None
                    || b.Id == "s" + _sizeIdx || b.Id == "c" + _colorIdx;
                bool hover = _hoverBtn != null && _hoverBtn.Id == b.Id;
                if (active && b.Id[0] != 'c')
                    using (var br = new SolidBrush(Color.FromArgb(220, Accent))) FillRounded(g, br, b.R, S(4));
                else if (hover)
                    using (var br = new SolidBrush(Color.FromArgb(48, 255, 255, 255))) FillRounded(g, br, b.R, S(4));
                bool disabled = (b.Id == "undo" && _annots.Count == 0) || (b.Id == "redo" && _redo.Count == 0);
                var color = disabled ? Color.FromArgb(90, fg) : (active ? Color.White : fg);
                if (b.Id == "copy") color = Color.FromArgb(80, 200, 120);
                if (b.Id == "cancel") color = Color.FromArgb(240, 110, 100);
                DrawIcon(g, b.Id, b.R, color, active);
            }
            if (!_tipRect.IsEmpty && _hoverBtn != null)
            {
                using (var bg = new SolidBrush(Color.FromArgb(240, 20, 20, 22))) FillRounded(g, bg, _tipRect, S(4));
                using (var font = new Font(AnnotRenderer.FontName, 12 * _scale, GraphicsUnit.Pixel))
                    TextRenderer.DrawText(g, _hoverBtn.Tip, font, _tipRect, Color.White, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            }
        }

        private void DrawIcon(Graphics g, string id, Rectangle r, Color color, bool active)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float s = _scale;
            float ox = r.X + (r.Width - 16 * s) / 2f, oy = r.Y + (r.Height - 16 * s) / 2f;
            Func<float, float, PointF> P = (x, y) => new PointF(ox + x * s, oy + y * s);
            using (var pen = new Pen(color, 1.6f * s) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
            using (var brush = new SolidBrush(color))
            {
                switch (id)
                {
                    case "rect": g.DrawRectangle(pen, ox + 1.5f * s, oy + 3 * s, 13 * s, 10 * s); break;
                    case "ellipse": g.DrawEllipse(pen, ox + 1 * s, oy + 2 * s, 14 * s, 12 * s); break;
                    case "arrow": AnnotRenderer.DrawArrow(g, P(2, 14), P(14.5f, 1.5f), color, 1.6f * s); break;
                    case "pen": g.DrawBezier(pen, P(1.5f, 13), P(5, 0), P(10, 18), P(14.5f, 3)); break;
                    case "marker":
                        using (var thick = new Pen(Color.FromArgb(150, color), 5 * s) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                            g.DrawLine(thick, P(3, 13), P(13, 3));
                        break;
                    case "mosaic":
                        for (int i = 0; i < 4; i++)
                            for (int j = 0; j < 4; j++)
                                using (var cb = new SolidBrush(Color.FromArgb((i + j) % 2 == 0 ? 255 : 80, color)))
                                    g.FillRectangle(cb, ox + (i * 4) * s, oy + (j * 4) * s, 4 * s, 4 * s);
                        break;
                    case "serial":
                        g.DrawEllipse(pen, ox + 1 * s, oy + 1 * s, 14 * s, 14 * s);
                        DrawCenteredText(g, "1", r, color, 10.5f * s, FontStyle.Bold);
                        break;
                    case "text": DrawCenteredText(g, "A", r, color, 16 * s, FontStyle.Regular); break;
                    case "translate": DrawCenteredText(g, "译", r, color, 15 * s, FontStyle.Bold); break;
                    case "ocr": DrawCenteredText(g, "字", r, color, 15 * s, FontStyle.Bold); break;
                    case "undo": Glyph(g, "", "↶", r, color); break;
                    case "redo": Glyph(g, "", "↷", r, color); break;
                    case "pin": Glyph(g, "", "钉", r, color); break;
                    case "save": Glyph(g, "", "存", r, color); break;
                    case "cancel": Glyph(g, "", "×", r, color); break;
                    case "copy": Glyph(g, "", "✓", r, color); break;
                    case "s0": case "s1": case "s2":
                    {
                        float rad = new[] { 2.2f, 3.6f, 5.2f }[id[1] - '0'] * s;
                        float cx = r.X + r.Width / 2f, cy = r.Y + r.Height / 2f;
                        g.FillEllipse(brush, cx - rad, cy - rad, rad * 2, rad * 2);
                        break;
                    }
                    default:
                        if (id[0] == 'c')
                        {
                            int idx = id[1] - '0';
                            float rad = 7.5f * s;
                            float cx = r.X + r.Width / 2f, cy = r.Y + r.Height / 2f;
                            using (var cb = new SolidBrush(Palette[idx])) g.FillEllipse(cb, cx - rad, cy - rad, rad * 2, rad * 2);
                            if (idx == _colorIdx)
                                using (var ring = new Pen(Color.White, 2 * s)) g.DrawEllipse(ring, cx - rad - 2.5f * s, cy - rad - 2.5f * s, rad * 2 + 5 * s, rad * 2 + 5 * s);
                            else if (Palette[idx].GetBrightness() < 0.2f)
                                using (var ring = new Pen(Color.FromArgb(120, 255, 255, 255), 1)) g.DrawEllipse(ring, cx - rad, cy - rad, rad * 2, rad * 2);
                        }
                        break;
                }
            }
            g.SmoothingMode = SmoothingMode.None;
        }

        private void Glyph(Graphics g, string mdl2, string fallback, Rectangle r, Color color)
        {
            if (HasMdl2)
            {
                using (var font = new Font("Segoe MDL2 Assets", 15 * _scale, GraphicsUnit.Pixel))
                    TextRenderer.DrawText(g, mdl2, font, r, color, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            }
            else DrawCenteredText(g, fallback, r, color, 15 * _scale, FontStyle.Regular);
        }

        private static void DrawCenteredText(Graphics g, string text, Rectangle r, Color color, float px, FontStyle style)
        {
            using (var font = new Font(AnnotRenderer.FontName, px, style, GraphicsUnit.Pixel))
                TextRenderer.DrawText(g, text, font, r, color, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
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
            if (id.Length == 2 && id[0] == 's') { _sizeIdx = id[1] - '0'; Repaint(bar: true); return; }
            if (id.Length == 2 && id[0] == 'c')
            {
                _colorIdx = id[1] - '0';
                if (_textBox != null) { _textBox.ForeColor = CurColor; _textBox.BackColor = TextBack(CurColor); }
                Repaint(bar: true);
                return;
            }
            switch (id)
            {
                case "undo": Undo(); break;
                case "redo": Redo(); break;
                case "cancel": Cancel(); break;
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
                int[] codes = { L | T, T, R | T, L, R, L | B, B, R | B };
                foreach (var h in HandleRects(_sel))
                {
                    var hit = Rectangle.Inflate(h, S(2), S(2));
                    if (hit.Contains(p)) return codes[i];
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
            if (_sel.Contains(_cursor))
            {
                if (_tool == Tool.None) Cursor = Cursors.SizeAll;
                else if (_tool == Tool.Text) Cursor = Cursors.IBeam;
                else Cursor = Cursors.Cross;
                return;
            }
            Cursor = _tool == Tool.None && _annots.Count == 0 ? Cursors.Cross : Cursors.Default;
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            _cursor = e.Location;
            if (e.Button == MouseButtons.Right) { OnRightClick(); return; }
            if (e.Button != MouseButtons.Left) return;
            if (_textBox != null)
            {
                CommitText();
                return;
            }
            if (_phase == Phase.Detect)
            {
                _drag = DragKind.Pending;
                _dragStart = e.Location;
                return;
            }
            var btn = ButtonAt(e.Location);
            if (btn != null) { OnButton(btn.Id); return; }
            if (_barRect.Contains(e.Location) || _propRect.Contains(e.Location)) return;
            int edges = EdgesAt(e.Location);
            if (edges != 0)
            {
                _drag = DragKind.Resize;
                _edges = edges;
                _dragStart = e.Location;
                _selAtStart = _sel;
                Repaint(bar: true, mag: true);
                return;
            }
            if (_sel.Contains(e.Location))
            {
                if (_tool == Tool.None)
                {
                    _drag = DragKind.Move;
                    _dragStart = e.Location;
                    _selAtStart = _sel;
                }
                else if (_tool == Tool.Text) StartText(e.Location);
                else if (_tool == Tool.Serial)
                {
                    int n = 1;
                    foreach (var a in _annots) if (a.Kind == Tool.Serial) n++;
                    var serial = new Annot { Kind = Tool.Serial, Color = CurColor, Size = CurSize(Tool.Serial), Number = n };
                    serial.Points.Add(e.Location);
                    _annots.Add(serial);
                    _redo.Clear();
                    Invalidate(AnnotVisual(serial));
                    Repaint(bar: true);
                }
                else
                {
                    _current = new Annot { Kind = _tool, Color = CurColor, Size = CurSize(_tool) };
                    _current.Points.Add(e.Location);
                    if (_tool == Tool.Rect || _tool == Tool.Ellipse || _tool == Tool.Arrow) _current.Points.Add(e.Location);
                    _drag = DragKind.Draw;
                    _lastDrawVis = AnnotVisual(_current);
                }
                return;
            }
            // 选区外：还没标注时重新选（单击选中鼠标下的区域，拖动画新框）
            if (_tool == Tool.None && _annots.Count == 0)
            {
                _phase = Phase.Detect;
                _sel = Rectangle.Empty;
                UpdateHover();
                _drag = DragKind.Pending;
                _dragStart = e.Location;
                Repaint(sel: true, mag: true, bar: true);
            }
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            var p = new Point(Math.Max(0, Math.Min(e.X, ClientSize.Width - 1)), Math.Max(0, Math.Min(e.Y, ClientSize.Height - 1)));
            if (p == _cursor && _drag == DragKind.None) return;
            _cursor = p;
            switch (_drag)
            {
                case DragKind.Pending:
                    if (Math.Abs(p.X - _dragStart.X) > 3 || Math.Abs(p.Y - _dragStart.Y) > 3)
                    {
                        _drag = DragKind.Create;
                        _sel = FromPoints(_dragStart, p);
                    }
                    Repaint(mag: true);
                    break;
                case DragKind.Create:
                    _sel = FromPoints(_dragStart, p);
                    Repaint(mag: true);
                    break;
                case DragKind.Move:
                {
                    var r = _selAtStart;
                    r.Offset(p.X - _dragStart.X, p.Y - _dragStart.Y);
                    r.X = Math.Max(0, Math.Min(r.X, ClientSize.Width - r.Width));
                    r.Y = Math.Max(0, Math.Min(r.Y, ClientSize.Height - r.Height));
                    if (r != _sel)
                    {
                        // 移动选区时标注跟着走
                        int dx = r.X - _sel.X, dy = r.Y - _sel.Y;
                        foreach (var a in _annots)
                            for (int i = 0; i < a.Points.Count; i++) a.Points[i] = new PointF(a.Points[i].X + dx, a.Points[i].Y + dy);
                        _sel = r;
                    }
                    Repaint();
                    break;
                }
                case DragKind.Resize:
                {
                    int dx = p.X - _dragStart.X, dy = p.Y - _dragStart.Y;
                    int l = _selAtStart.Left, t = _selAtStart.Top, rr = _selAtStart.Right, b = _selAtStart.Bottom;
                    if ((_edges & L) != 0) l += dx;
                    if ((_edges & R) != 0) rr += dx;
                    if ((_edges & T) != 0) t += dy;
                    if ((_edges & B) != 0) b += dy;
                    var r = Rectangle.FromLTRB(Math.Min(l, rr), Math.Min(t, b), Math.Max(l, rr), Math.Max(t, b));
                    r = Rectangle.Intersect(r, ClientRectangle);
                    if (r.Width < 1) r.Width = 1;
                    if (r.Height < 1) r.Height = 1;
                    _sel = r;
                    Repaint(mag: true);
                    break;
                }
                case DragKind.Draw:
                    if (_current.Kind == Tool.Rect || _current.Kind == Tool.Ellipse || _current.Kind == Tool.Arrow)
                    {
                        var end = p;
                        if ((ModifierKeys & Keys.Shift) != 0) end = Constrain(_current.Points[0], p, _current.Kind == Tool.Arrow);
                        _current.Points[1] = end;
                    }
                    else
                    {
                        var last = _current.Points[_current.Points.Count - 1];
                        if (Math.Abs(last.X - p.X) >= 1 || Math.Abs(last.Y - p.Y) >= 1) _current.Points.Add(p);
                    }
                    var vis = AnnotVisual(_current);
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
                        if ((hb == null ? null : hb.Id) != (_hoverBtn == null ? null : _hoverBtn.Id))
                        {
                            _hoverBtn = hb;
                            Repaint(bar: true);
                        }
                    }
                    break;
            }
            UpdateCursorShape();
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

        private Rectangle AnnotVisual(Annot a)
        {
            var box = Rectangle.Ceiling(a.Box());
            int pad = (int)Math.Ceiling(a.Size * 5) + 4;
            box.Inflate(pad, pad);
            return box;
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button != MouseButtons.Left) return;
            switch (_drag)
            {
                case DragKind.Pending:
                    _sel = _hover.IsEmpty ? MonitorAt(_cursor) : _hover;
                    _phase = Phase.Selected;
                    break;
                case DragKind.Create:
                    if (_sel.Width < 3 || _sel.Height < 3) _sel = _hover.IsEmpty ? MonitorAt(_cursor) : _hover;
                    _phase = Phase.Selected;
                    break;
                case DragKind.Draw:
                    if (_current != null)
                    {
                        var box = _current.Box();
                        bool shape = _current.Kind == Tool.Rect || _current.Kind == Tool.Ellipse || _current.Kind == Tool.Arrow;
                        if (!shape || box.Width >= 2 || box.Height >= 2)
                        {
                            _annots.Add(_current);
                            _redo.Clear();
                        }
                        Invalidate(AnnotVisual(_current));
                        _current = null;
                    }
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
            if (_textBox != null) { CancelText(); return; }
            if (_drag != DragKind.None)
            {
                if (_current != null) Invalidate(AnnotVisual(_current));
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
                _phase = Phase.Detect;
                _sel = Rectangle.Empty;
                UpdateHover();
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
                if (key == Keys.Escape) { CancelText(); return true; }
                if (key == Keys.Enter && ctrl) { CommitText(); return true; }
                return base.ProcessCmdKey(ref msg, keyData);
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
                    if (ctrl && shift) { if (_phase == Phase.Selected) Finish("ocr"); return true; }
                    if (ctrl) { if (_phase == Phase.Selected) Finish("copy"); else CopyColor(); return true; }
                    if (!alt && ShowMagnifier) { CopyColor(); return true; }
                    break;
                case Keys.A:
                    if (ctrl) { SelectAll(); return true; }
                    break;
                case Keys.S:
                    if (ctrl && _phase == Phase.Selected) { Finish("save"); return true; }
                    break;
                case Keys.P:
                    if (ctrl && _phase == Phase.Selected) { Finish("pin"); return true; }
                    break;
                case Keys.T:
                    if (ctrl && _phase == Phase.Selected) { Finish("translate"); return true; }
                    break;
                case Keys.Z:
                    if (ctrl && shift) { Redo(); return true; }
                    if (ctrl) { Undo(); return true; }
                    break;
                case Keys.Y:
                    if (ctrl) { Redo(); return true; }
                    break;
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
            if (shift)
            {
                // 向箭头方向扩大
                if (dx < 0) { r.X -= 1; r.Width += 1; } else if (dx > 0) r.Width += 1;
                if (dy < 0) { r.Y -= 1; r.Height += 1; } else if (dy > 0) r.Height += 1;
            }
            else if (ctrl)
            {
                // 向箭头方向收缩（对边往里收）
                if (dx < 0 && r.Width > 1) r.Width -= 1; else if (dx > 0 && r.Width > 1) { r.X += 1; r.Width -= 1; }
                if (dy < 0 && r.Height > 1) r.Height -= 1; else if (dy > 0 && r.Height > 1) { r.Y += 1; r.Height -= 1; }
            }
            else r.Offset(dx, dy);
            r = Rectangle.Intersect(r, ClientRectangle);
            if (r.Width < 1 || r.Height < 1) return;
            if (!shift && !ctrl)
                foreach (var a in _annots)
                    for (int i = 0; i < a.Points.Count; i++) a.Points[i] = new PointF(a.Points[i].X + (r.X - _sel.X), a.Points[i].Y + (r.Y - _sel.Y));
            _sel = r;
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

        private void Undo()
        {
            CommitText();
            if (_annots.Count == 0) return;
            var a = _annots[_annots.Count - 1];
            _annots.RemoveAt(_annots.Count - 1);
            _redo.Add(a);
            Invalidate(AnnotVisual(a));
            Repaint(bar: true);
        }

        private void Redo()
        {
            if (_redo.Count == 0) return;
            var a = _redo[_redo.Count - 1];
            _redo.RemoveAt(_redo.Count - 1);
            _annots.Add(a);
            Invalidate(AnnotVisual(a));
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
                _annots.Add(a);
                _redo.Clear();
            }
            RemoveTextBox();
        }

        private void CancelText() { RemoveTextBox(); }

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
                {
                    var img = Compose(true);
                    var path = ImageActions.Save(this, img);
                    img.Dispose();
                    if (path == null) return; // 取消保存：回到截图界面
                    break;
                }
                case "pin":
                {
                    var pin = new PinForm(Compose(true), screenRect.Location);
                    pin.Show();
                    break;
                }
                case "translate":
                case "ocr":
                    // 识别用不带标注的原图（标注会挡住文字）
                    using (var raw = Compose(false)) Program.RecognizeAndSend(raw, action, screenRect);
                    break;
                default:
                    return;
            }
            Program.Emit("{\"event\":\"shot\",\"state\":\"done\",\"action\":\"" + action + "\",\"w\":" + _sel.Width + ",\"h\":" + _sel.Height + "}");
            Close();
        }

        private void Cancel()
        {
            Program.Emit("{\"event\":\"shot\",\"state\":\"cancel\"}");
            Close();
        }
    }
}
