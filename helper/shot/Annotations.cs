// 标注：矩形、椭圆、箭头、画笔、记号笔、马赛克、文字、序号。坐标是截图位图的像素坐标。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;

namespace QuickTranslator.Shot
{
    internal enum Tool { None, Rect, Ellipse, Arrow, Pen, Marker, Mosaic, Text, Serial }

    internal sealed class Annot
    {
        public Tool Kind;
        public Color Color;
        /// <summary>线宽（像素）；文字是字号，序号是圆的半径</summary>
        public float Size;
        public readonly List<PointF> Points = new List<PointF>();
        public string Text;
        public int Number;

        public RectangleF Box()
        {
            if (Points.Count == 0) return RectangleF.Empty;
            float l = Points[0].X, t = Points[0].Y, r = l, b = t;
            foreach (var p in Points)
            {
                l = Math.Min(l, p.X); t = Math.Min(t, p.Y);
                r = Math.Max(r, p.X); b = Math.Max(b, p.Y);
            }
            return RectangleF.FromLTRB(l, t, r, b);
        }
    }

    internal static class AnnotRenderer
    {
        public const string FontName = "Microsoft YaHei UI";

        /// <param name="mosaic">与截图同尺寸的打码位图（只有马赛克用到）</param>
        public static void Draw(Graphics g, Annot a, Func<Bitmap> mosaic)
        {
            if (a.Points.Count == 0) return;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var p0 = a.Points[0];
            var p1 = a.Points[a.Points.Count - 1];
            switch (a.Kind)
            {
                case Tool.Rect:
                {
                    var r = Normalize(p0, p1);
                    if (r.Width < 1 && r.Height < 1) return;
                    using (var pen = new Pen(a.Color, a.Size) { LineJoin = LineJoin.Miter })
                    {
                        g.SmoothingMode = SmoothingMode.None;
                        g.DrawRectangle(pen, r.X, r.Y, r.Width, r.Height);
                    }
                    break;
                }
                case Tool.Ellipse:
                {
                    var r = Normalize(p0, p1);
                    if (r.Width < 1 && r.Height < 1) return;
                    using (var pen = new Pen(a.Color, a.Size)) g.DrawEllipse(pen, r);
                    break;
                }
                case Tool.Arrow:
                    DrawArrow(g, p0, p1, a.Color, a.Size);
                    break;
                case Tool.Pen:
                    using (var pen = new Pen(a.Color, a.Size) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
                    using (var path = StrokePath(a.Points))
                        g.DrawPath(pen, path);
                    break;
                case Tool.Marker:
                    // 半透明荧光笔：整条路径一次画完，自身交叠处不会叠深
                    using (var pen = new Pen(Color.FromArgb(110, a.Color), a.Size) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
                    using (var path = StrokePath(a.Points))
                        g.DrawPath(pen, path);
                    break;
                case Tool.Mosaic:
                    using (var pen = new Pen(Color.Black, a.Size) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
                    using (var path = StrokePath(a.Points))
                    {
                        path.Widen(pen);
                        var state = g.Save();
                        g.SetClip(path, CombineMode.Intersect);
                        g.SmoothingMode = SmoothingMode.None;
                        g.InterpolationMode = InterpolationMode.NearestNeighbor;
                        var bmp = mosaic();
                        var bounds = Rectangle.Ceiling(path.GetBounds());
                        bounds.Inflate(2, 2);
                        bounds.Intersect(new Rectangle(0, 0, bmp.Width, bmp.Height));
                        if (!bounds.IsEmpty) g.DrawImage(bmp, bounds, bounds, GraphicsUnit.Pixel);
                        g.Restore(state);
                    }
                    break;
                case Tool.Text:
                    if (string.IsNullOrEmpty(a.Text)) return;
                    using (var font = new Font(FontName, a.Size, GraphicsUnit.Pixel))
                    using (var brush = new SolidBrush(a.Color))
                    {
                        g.TextRenderingHint = TextRenderingHint.AntiAlias;
                        g.DrawString(a.Text, font, brush, p0, StringFormat.GenericTypographic);
                    }
                    break;
                case Tool.Serial:
                {
                    float r = a.Size;
                    using (var brush = new SolidBrush(a.Color))
                        g.FillEllipse(brush, p0.X - r, p0.Y - r, r * 2, r * 2);
                    using (var font = new Font(FontName, r * 1.1f, FontStyle.Bold, GraphicsUnit.Pixel))
                    using (var fg = new SolidBrush(IsLight(a.Color) ? Color.FromArgb(30, 30, 30) : Color.White))
                    using (var fmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                    {
                        g.TextRenderingHint = TextRenderingHint.AntiAlias;
                        g.DrawString(a.Number.ToString(), font, fg, new RectangleF(p0.X - r, p0.Y - r + r * 0.06f, r * 2, r * 2), fmt);
                    }
                    break;
                }
            }
        }

        public static bool IsLight(Color c)
        {
            return c.R * 0.299 + c.G * 0.587 + c.B * 0.114 > 186;
        }

        public static RectangleF Normalize(PointF a, PointF b)
        {
            return RectangleF.FromLTRB(Math.Min(a.X, b.X), Math.Min(a.Y, b.Y), Math.Max(a.X, b.X), Math.Max(a.Y, b.Y));
        }

        private static GraphicsPath StrokePath(List<PointF> pts)
        {
            var path = new GraphicsPath();
            if (pts.Count == 1) path.AddLine(pts[0], new PointF(pts[0].X + 0.1f, pts[0].Y + 0.1f)); // 单击也留一个点
            else path.AddLines(pts.ToArray());
            return path;
        }

        /// <summary>箭头：线身到箭头底边为止，箭头是实心三角，大小随线宽</summary>
        public static void DrawArrow(Graphics g, PointF from, PointF to, Color color, float width)
        {
            float dx = to.X - from.X, dy = to.Y - from.Y;
            float len = (float)Math.Sqrt(dx * dx + dy * dy);
            if (len < 1) return;
            float ux = dx / len, uy = dy / len;
            float head = Math.Min(len, Math.Max(10f, width * 4.5f));
            float half = head * 0.45f;
            var baseCenter = new PointF(to.X - ux * head, to.Y - uy * head);
            var left = new PointF(baseCenter.X - uy * half, baseCenter.Y + ux * half);
            var right = new PointF(baseCenter.X + uy * half, baseCenter.Y - ux * half);
            using (var pen = new Pen(color, width) { StartCap = LineCap.Round, EndCap = LineCap.Flat })
                g.DrawLine(pen, from, new PointF(baseCenter.X + ux * 1f, baseCenter.Y + uy * 1f));
            using (var brush = new SolidBrush(color))
                g.FillPolygon(brush, new[] { to, left, right });
        }

        /// <summary>马赛克底图：整张截图按 block 像素一格取平均色</summary>
        public static Bitmap Pixelate(Bitmap src, int block)
        {
            int sw = Math.Max(1, (src.Width + block - 1) / block);
            int sh = Math.Max(1, (src.Height + block - 1) / block);
            using (var small = new Bitmap(sw, sh, System.Drawing.Imaging.PixelFormat.Format32bppPArgb))
            {
                using (var g = Graphics.FromImage(small))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBilinear;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g.DrawImage(src, new RectangleF(0, 0, src.Width / (float)block, src.Height / (float)block),
                        new RectangleF(0, 0, src.Width, src.Height), GraphicsUnit.Pixel);
                }
                var big = new Bitmap(src.Width, src.Height, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
                using (var g = Graphics.FromImage(big))
                {
                    g.InterpolationMode = InterpolationMode.NearestNeighbor;
                    g.PixelOffsetMode = PixelOffsetMode.Half;
                    g.DrawImage(small, new Rectangle(0, 0, sw * block, sh * block), new Rectangle(0, 0, sw, sh), GraphicsUnit.Pixel);
                }
                return big;
            }
        }
    }
}
