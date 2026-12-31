// 贴图：截图钉在屏幕最上层（对应 PixPin 的 Pin）。
//   拖动移动；滚轮缩放（以鼠标处为中心）；Ctrl+滚轮调透明度；双击 / Esc 关闭；
//   右键菜单：复制、保存、翻译图中文字、识别文字并复制、置顶、原始大小、关闭。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Windows.Forms;

namespace QuickTranslator.Shot
{
    internal sealed class PinForm : Form
    {
        private const int CS_DROPSHADOW = 0x20000;
        private readonly Bitmap _image;
        private float _zoom = 1f;
        private bool _dragging;
        private Point _dragFrom;
        private Point _formFrom;
        private bool _moved;
        private string _badge;
        private readonly Timer _badgeTimer = new Timer { Interval = 900 };
        private readonly ContextMenuStrip _menu = new ContextMenuStrip { ShowImageMargin = false };
        private readonly List<KeyValuePair<Keys, Action>> _shortcuts = new List<KeyValuePair<Keys, Action>>();

        /// <param name="fit">长图：比屏幕高时缩小到放得下</param>
        public PinForm(Bitmap image, Point screenLocation, bool fit = false)
        {
            _image = image;
            if (fit)
            {
                var area = Screen.FromPoint(screenLocation).WorkingArea;
                _zoom = Math.Max(0.1f, Math.Min(1f, area.Height * 0.9f / image.Height));
                int h = ZoomedSize(_zoom).Height;
                screenLocation.Y = Ui.Clamp(screenLocation.Y, area.Top, area.Bottom - h);
            }
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            KeyPreview = true;
            Text = "Quick Translator 贴图";
            Bounds = new Rectangle(screenLocation, ZoomedSize(_zoom));
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);

            AddItem("复制", "Ctrl+C", Keys.Control | Keys.C, () => { ImageActions.Copy(_image); ShowBadge("已复制"); });
            AddItem("保存…", "Ctrl+S", Keys.Control | Keys.S, () => ImageActions.Save(this, _image));
            _menu.Items.Add("-");
            AddItem("翻译图中文字", "Ctrl+T", Keys.Control | Keys.T, () => Recognize("translate"));
            AddItem("识别文字并复制", "Ctrl+Shift+C", Keys.Control | Keys.Shift | Keys.C, () => Recognize("ocr"));
            _menu.Items.Add("-");
            var top = new ToolStripMenuItem("置顶") { Checked = true };
            top.Click += (s, e) => top.Checked = TopMost = !TopMost;
            _menu.Items.Add(top);
            Action reset = () => SetZoom(1f, new Point(Width / 2, Height / 2));
            AddItem("原始大小", "Ctrl+0", Keys.Control | Keys.D0, reset);
            _shortcuts.Add(new KeyValuePair<Keys, Action>(Keys.Control | Keys.NumPad0, reset));
            _menu.Items.Add("-");
            AddItem("关闭", "Esc", Keys.Escape, Close);
            _badgeTimer.Tick += (s, e) => { _badgeTimer.Stop(); _badge = null; Invalidate(); };
        }

        private void AddItem(string text, string shortcut, Keys keys, Action action)
        {
            _menu.Items.Add(new ToolStripMenuItem(text, null, (s, e) => action()) { ShortcutKeyDisplayString = shortcut });
            _shortcuts.Add(new KeyValuePair<Keys, Action>(keys, action));
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            // 多按了别的修饰键也算；几个都符合时取修饰键最多的（Ctrl+Shift+C 不是 Ctrl+C）
            var hit = _shortcuts.Where(k => (k.Key & Keys.KeyCode) == (keyData & Keys.KeyCode) && (k.Key & keyData & Keys.Modifiers) == (k.Key & Keys.Modifiers))
                .OrderByDescending(k => k.Key & Keys.Modifiers).FirstOrDefault();
            if (hit.Value == null) return base.ProcessCmdKey(ref msg, keyData);
            hit.Value();
            return true;
        }

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ClassStyle |= CS_DROPSHADOW;
                cp.ExStyle |= Native.WS_EX_TOOLWINDOW; // 不进 Alt+Tab
                return cp;
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            Bounds = new Rectangle(Location, ZoomedSize(_zoom)); // 物理像素 1:1，正好盖在截图的位置上（长图按屏幕高度缩小）
            Activate();
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            base.OnFormClosed(e);
            _badgeTimer.Dispose();
            _menu.Dispose();
            _image.Dispose();
        }

        protected override void OnActivated(EventArgs e) { base.OnActivated(e); Invalidate(); }
        protected override void OnDeactivate(EventArgs e) { base.OnDeactivate(e); Invalidate(); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.InterpolationMode = Math.Abs(_zoom - 1f) < 0.001f ? InterpolationMode.NearestNeighbor : InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.DrawImage(_image, ClientRectangle, new Rectangle(0, 0, _image.Width, _image.Height), GraphicsUnit.Pixel);
            g.PixelOffsetMode = PixelOffsetMode.Default;
            var border = ContainsFocus ? OverlayForm.Accent : Color.FromArgb(110, 128, 128, 128);
            using (var pen = new Pen(border, 1)) g.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
            if (_badge != null)
            {
                float scale = Native.ScaleAt(PointToScreen(Point.Empty));
                using (var font = new Font(AnnotRenderer.FontName, 12 * scale, GraphicsUnit.Pixel))
                {
                    var size = TextRenderer.MeasureText(_badge, font);
                    var r = new Rectangle((Width - size.Width) / 2 - 8, (Height - size.Height) / 2 - 4, size.Width + 16, size.Height + 8);
                    using (var bg = new SolidBrush(Color.FromArgb(200, 20, 20, 22))) g.FillRectangle(bg, r);
                    TextRenderer.DrawText(g, _badge, font, r, Color.White, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
                }
            }
        }

        private void ShowBadge(string text)
        {
            _badge = text;
            _badgeTimer.Stop();
            _badgeTimer.Start();
            Invalidate();
        }

        // ---------- 鼠标 ----------

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;
            _dragging = true;
            _moved = false;
            _dragFrom = Cursor.Position;
            _formFrom = Location;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (!_dragging) return;
            var p = Cursor.Position;
            if (!_moved && Math.Abs(p.X - _dragFrom.X) < 2 && Math.Abs(p.Y - _dragFrom.Y) < 2) return;
            _moved = true;
            Location = new Point(_formFrom.X + p.X - _dragFrom.X, _formFrom.Y + p.Y - _dragFrom.Y);
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            _dragging = false;
            if (e.Button == MouseButtons.Right) _menu.Show(this, e.Location);
        }

        protected override void OnMouseDoubleClick(MouseEventArgs e)
        {
            base.OnMouseDoubleClick(e);
            if (e.Button == MouseButtons.Left) Close();
        }

        protected override void OnMouseWheel(MouseEventArgs e)
        {
            base.OnMouseWheel(e);
            int steps = Math.Abs(e.Delta) < 120 ? Math.Sign(e.Delta) : e.Delta / 120;
            if ((ModifierKeys & Keys.Control) != 0)
            {
                Opacity = Math.Max(0.2, Math.Min(1.0, Opacity + steps * 0.1));
                ShowBadge("透明度 " + (int)Math.Round(Opacity * 100) + "%");
                return;
            }
            SetZoom(_zoom * (float)Math.Pow(1.1, steps), e.Location);
        }

        private Size ZoomedSize(float zoom)
        {
            return new Size(Math.Max(8, (int)Math.Round(_image.Width * zoom)), Math.Max(8, (int)Math.Round(_image.Height * zoom)));
        }

        /// <summary>缩放，保持鼠标下的那一点不动</summary>
        private void SetZoom(float zoom, Point anchor)
        {
            zoom = Math.Max(0.1f, Math.Min(5f, zoom));
            if (Math.Abs(zoom - 1f) < 0.04f) zoom = 1f;
            var size = ZoomedSize(zoom);
            float fx = Width > 0 ? anchor.X / (float)Width : 0.5f, fy = Height > 0 ? anchor.Y / (float)Height : 0.5f;
            var screenAnchor = PointToScreen(anchor);
            _zoom = zoom;
            Bounds = new Rectangle((int)Math.Round(screenAnchor.X - fx * size.Width), (int)Math.Round(screenAnchor.Y - fy * size.Height), size.Width, size.Height);
            ShowBadge((int)Math.Round(zoom * 100) + "%");
        }

        private void Recognize(string action)
        {
            Program.RecognizeAndSend(_image, action, Bounds);
            ShowBadge(action == "translate" ? "正在识别…" : "正在识别并复制…");
        }
    }

    /// <summary>复制 / 保存图片（截图界面和贴图共用）</summary>
    internal static class ImageActions
    {
        private static string _lastDir;

        /// <summary>不带透明通道的副本（白底）</summary>
        public static Bitmap Opaque(Bitmap image)
        {
            var opaque = new Bitmap(image.Width, image.Height, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(opaque))
            {
                g.Clear(Color.White);
                g.DrawImage(image, new Rectangle(0, 0, image.Width, image.Height), 0, 0, image.Width, image.Height, GraphicsUnit.Pixel);
            }
            return opaque;
        }

        public static void Copy(Bitmap image)
        {
            try
            {
                var data = new DataObject();
                using (var opaque = Opaque(image)) data.SetData(DataFormats.Bitmap, true, new Bitmap(opaque));
                // 同时给 PNG（聊天软件、浏览器优先用它，不丢颜色）
                var png = new MemoryStream();
                image.Save(png, ImageFormat.Png);
                data.SetData("PNG", false, png);
                Clipboard.SetDataObject(data, true, 5, 60);
            }
            catch (Exception e) { Host.EmitError("copy", e); }
        }

        /// <summary>弹出保存对话框；取消时返回 null</summary>
        public static string Save(IWin32Window owner, Bitmap image)
        {
            using (var dlg = new SaveFileDialog())
            {
                dlg.Title = "保存截图";
                dlg.Filter = "PNG 图片|*.png|JPEG 图片|*.jpg|BMP 图片|*.bmp";
                dlg.FileName = "截图_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".png";
                dlg.InitialDirectory = _lastDir ?? Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
                dlg.AddExtension = true;
                if (dlg.ShowDialog(owner) != DialogResult.OK) return null;
                var path = dlg.FileName;
                var ext = Path.GetExtension(path).ToLowerInvariant();
                var format = ext == ".jpg" || ext == ".jpeg" ? ImageFormat.Jpeg : ext == ".bmp" ? ImageFormat.Bmp : ImageFormat.Png;
                try
                {
                    if (format == ImageFormat.Png) image.Save(path, format);
                    else using (var opaque = Opaque(image)) opaque.Save(path, format);
                    _lastDir = Path.GetDirectoryName(path);
                    return path;
                }
                catch (Exception e)
                {
                    Host.EmitError("save", e);
                    MessageBox.Show(owner, "保存失败：" + e.Message, "Quick Translator", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return null;
                }
            }
        }
    }
}
