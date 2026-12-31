// 截图界面的外观：主题色（取值与 nsh.json / src/theme.ts 的同名令牌一致）、Lucide 图标、浮起面板和按钮。
// 截图工具栏（Overlay.cs）和滚动截图的面板（Scroll.cs）共用，全部用 GDI+ 画（分层窗口需要正确的透明度，不能用 TextRenderer）。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace QuickTranslator.Shot
{
    internal sealed class UiTheme
    {
        public Color Surface, Foreground, Muted, Border, Fill, Primary, OnPrimary, Highlight, Destructive, Shadow;

        /// <summary>system / light / dark / pink，由主程序的「外观」设置传来</summary>
        public static string Name = "system";

        private static Color Hex(uint rgba)
        {
            return Color.FromArgb((int)(rgba & 0xFF), (int)(rgba >> 24), (int)(rgba >> 16 & 0xFF), (int)(rgba >> 8 & 0xFF));
        }

        private static readonly UiTheme Light = new UiTheme
        {
            Surface = Hex(0xFCF9F3FF), Foreground = Hex(0x2B2925FF), Muted = Hex(0x6C6355FF), Border = Hex(0x3B352D21), Fill = Hex(0x3B352D14),
            Primary = Hex(0x3B352DFF), OnPrimary = Hex(0xFBF8F2FF), Highlight = Hex(0x8A5A2BFF), Destructive = Hex(0xB8432FFF), Shadow = Hex(0x3B2A1AFF),
        };
        private static readonly UiTheme Dark = new UiTheme
        {
            Surface = Hex(0x262420FF), Foreground = Hex(0xEBE6DCFF), Muted = Hex(0xA19A8EFF), Border = Hex(0xEBE6DC1F), Fill = Hex(0xEBE6DC17),
            Primary = Hex(0xE6DCCBFF), OnPrimary = Hex(0x1E1D1BFF), Highlight = Hex(0xD4A66AFF), Destructive = Hex(0xE0644CFF), Shadow = Hex(0x000000FF),
        };
        private static readonly UiTheme Pink = new UiTheme
        {
            Surface = Hex(0xFFFAFCFF), Foreground = Hex(0x3B1D2AFF), Muted = Hex(0x8A5A6EFF), Border = Hex(0xBE185D29), Fill = Hex(0xBE185D1F),
            Primary = Hex(0xE6336EFF), OnPrimary = Hex(0xFFFFFFFF), Highlight = Hex(0xC2185BFF), Destructive = Hex(0xFF3B30FF), Shadow = Hex(0x3B1D2AFF),
        };

        /// <summary>打开截图界面时取一次</summary>
        public static UiTheme Resolve()
        {
            return Name == "pink" ? Pink : Name == "dark" || Name != "light" && SystemIsDark() ? Dark : Light;
        }

        private static bool SystemIsDark()
        {
            try
            {
                var v = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1);
                return v is int && (int)v == 0;
            }
            catch { return false; }
        }
    }

    internal static class Ui
    {
        // 尺寸（96 DPI 下的像素，乘缩放比例）：按钮 32、图标 18；面板圆角 10、内边距 4、按钮圆角 6（同心）
        public const float ButtonSize = 32, IconSize = 18, Pad = 4, Gap = 2, SeparatorWidth = 13, PanelRadius = 10, ButtonRadius = 6;
        /// <summary>投影向外扩出的范围</summary>
        public const float ShadowSize = 10;

        /// <summary>96 DPI 下的尺寸 → 物理像素</summary>
        public static int Px(float v, float scale) { return (int)Math.Round(v * scale); }

        public static int Clamp(int v, int lo, int hi) { return Math.Max(lo, Math.Min(v, hi)); }

        /// <summary>从 (left, top) 起排一行按钮（left、top 是面板的左上角），id 为 "|" 的是分隔线；返回面板宽度</summary>
        public static int Row(IEnumerable<string[]> items, int left, int top, float scale, List<float> separators, Action<string[], Rectangle> add)
        {
            int size = Px(ButtonSize, scale), gap = Px(Gap, scale), pad = Px(Pad, scale), sep = Px(SeparatorWidth, scale), x = left + pad;
            foreach (var it in items)
            {
                if (it[0] == "|") { separators.Add(x - gap + sep / 2f); x += sep - gap; continue; }
                add(it, new Rectangle(x, top + pad, size, size));
                x += size + gap;
            }
            return x - gap + pad - left;
        }

        public static GraphicsPath Rounded(RectangleF r, float radius)
        {
            var path = new GraphicsPath();
            float d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
            if (d < 1) { path.AddRectangle(r); return path; }
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        public static void FillRounded(Graphics g, Color color, RectangleF r, float radius)
        {
            var mode = g.SmoothingMode;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = Rounded(r, radius))
            using (var brush = new SolidBrush(color)) g.FillPath(brush, path);
            g.SmoothingMode = mode;
        }

        /// <summary>浮起的面板：柔和投影 + 底色 + 细边</summary>
        public static void Panel(Graphics g, UiTheme t, RectangleF r, float scale, float radius = PanelRadius)
        {
            int layers = Math.Max(4, (int)Math.Round(ShadowSize * scale));
            for (int i = layers; i > 0; i--)
            {
                // 从外到内叠加，越靠近面板越深；整体向下偏一点
                float spread = i * 0.8f;
                var s = RectangleF.Inflate(r, spread, spread);
                s.Offset(0, 1.5f * scale);
                FillRounded(g, Color.FromArgb(Math.Max(1, (int)(34f / layers)), t.Shadow), s, radius * scale + spread);
            }
            FillRounded(g, t.Surface, r, radius * scale);
            var mode = g.SmoothingMode;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float w = Math.Max(1, scale);
            using (var path = Rounded(RectangleF.Inflate(r, -w / 2, -w / 2), radius * scale - w / 2))
            using (var pen = new Pen(t.Border, w)) g.DrawPath(pen, path);
            g.SmoothingMode = mode;
        }

        /// <summary>按钮底色和图标颜色</summary>
        /// <param name="hover">悬停程度 0–1（淡入淡出）</param>
        public static Color ButtonBack(Graphics g, UiTheme t, RectangleF r, float scale, float hover, bool active, bool primary, bool disabled, bool danger)
        {
            float radius = ButtonRadius * scale;
            if (primary)
            {
                FillRounded(g, t.Primary, r, radius);
                if (hover > 0) FillRounded(g, Color.FromArgb((int)(36 * hover), t.OnPrimary), r, radius);
                return t.OnPrimary;
            }
            if (disabled) return Color.FromArgb(90, t.Muted);
            if (active) FillRounded(g, Color.FromArgb(44, t.Highlight), r, radius);
            if (hover > 0) FillRounded(g, Color.FromArgb((int)(t.Fill.A * hover), t.Fill), r, radius);
            if (active) return t.Highlight;
            return danger && hover > 0.5f ? t.Destructive : t.Foreground;
        }

        public static void Separator(Graphics g, UiTheme t, float centerX, RectangleF panel, float scale)
        {
            float w = Math.Max(1, (float)Math.Round(scale)), h = 16 * scale;
            using (var b = new SolidBrush(t.Border)) g.FillRectangle(b, (float)Math.Round(centerX - w / 2), panel.Y + (panel.Height - h) / 2, w, h);
        }

        public static void Text(Graphics g, string text, RectangleF r, Color color, float px, StringAlignment align = StringAlignment.Center)
        {
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            using (var font = new Font(AnnotRenderer.FontName, px, GraphicsUnit.Pixel))
            using (var fmt = new StringFormat(StringFormatFlags.NoWrap) { Alignment = align, LineAlignment = StringAlignment.Center, Trimming = StringTrimming.EllipsisCharacter })
            using (var brush = new SolidBrush(color)) g.DrawString(text, font, brush, r, fmt);
        }

        public static float TextWidth(string text, float px)
        {
            using (var bmp = new Bitmap(1, 1))
            using (var g = Graphics.FromImage(bmp))
            using (var font = new Font(AnnotRenderer.FontName, px, GraphicsUnit.Pixel))
            {
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                return g.MeasureString(text, font).Width;
            }
        }

        // ---------- 提示：说明 + 快捷键（用两个空格隔开） ----------

        private static string[] SplitTip(string tip) { return tip.Split(new[] { "  " }, 2, StringSplitOptions.None); }

        public static Size TipSize(string tip, float scale)
        {
            var parts = SplitTip(tip);
            float w = TextWidth(parts[0], 12 * scale) + 12 * scale;
            if (parts.Length > 1) w += TextWidth(parts[1], 11 * scale) + 8 * scale;
            return new Size((int)Math.Ceiling(w), Px(28, scale));
        }

        public static void Tip(Graphics g, UiTheme t, Rectangle r, string tip, float scale)
        {
            var parts = SplitTip(tip);
            Panel(g, t, r, scale, ButtonRadius);
            float lw = TextWidth(parts[0], 12 * scale);
            Text(g, parts[0], new RectangleF(r.X + 6 * scale, r.Y, lw + 2, r.Height), t.Foreground, 12 * scale, StringAlignment.Near);
            if (parts.Length < 2) return;
            var chip = new RectangleF(r.X + 8 * scale + lw, r.Y + 5 * scale, r.Right - 6 * scale - (r.X + 8 * scale + lw), r.Height - 10 * scale);
            FillRounded(g, t.Fill, chip, 4 * scale);
            Text(g, parts[1], chip, t.Muted, 11 * scale);
        }

        // ---------- 图标：Lucide v0.460.0（ISC，许可见 src/ui/icons/LICENSE.txt），24×24 画布、线宽 2 ----------

        private static readonly Dictionary<string, string> IconData = new Dictionary<string, string>
        {
            { "rect", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" },
            { "ellipse", "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0z" },
            { "serial", "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0z M9.5 9.5 12 7.5v9" },
            { "arrow", "M13 5H19V11 M19 5L5 19" },
            { "pen", "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z M15 5l4 4" },
            { "marker", "M9 11l-6 6v3h9l3-3 M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" },
            { "mosaic", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M3 12h18 M12 3v18" },
            { "text", "M4 7L4 4L20 4L20 7 M9 20L15 20 M12 4L12 20" },
            { "undo", "M9 14L4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" },
            { "redo", "M15 14l5-5-5-5 M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13" },
            { "scroll", "M15 12h-5 M15 8h-5 M19 17V5a2 2 0 0 0-2-2H4 M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3" },
            { "translate", "M5 8l6 6 M4 14l6-6 2-3 M2 5h12 M7 2h1 M22 22l-5-10-5 10 M14 18h6" },
            { "ocr", "M3 7V5a2 2 0 0 1 2-2h2 M17 3h2a2 2 0 0 1 2 2v2 M21 17v2a2 2 0 0 1-2 2h-2 M7 21H5a2 2 0 0 1-2-2v-2 M7 8h8 M7 12h10 M7 16h6" },
            { "pin", "M12 17v5 M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" },
            { "save", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10L12 15L17 10 M12 15L12 3" },
            { "cancel", "M18 6L6 18 M6 6l12 12" },
            { "copy", "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" },
            { "auto", "M7 6l5 5 5-5 M7 13l5 5 5-5" },
            { "pause", "M15 4h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M7 4h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" },
        };
        private static readonly Dictionary<string, GraphicsPath> IconPaths = new Dictionary<string, GraphicsPath>();

        public static void Icon(Graphics g, string id, RectangleF r, Color color, float scale)
        {
            string data;
            if (!IconData.TryGetValue(id, out data)) return;
            GraphicsPath path;
            if (!IconPaths.TryGetValue(id, out path)) IconPaths[id] = path = SvgPath.Parse(data);
            var state = g.Save();
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            float size = IconSize * scale;
            g.TranslateTransform((float)Math.Round(r.X + (r.Width - size) / 2), (float)Math.Round(r.Y + (r.Height - size) / 2));
            g.ScaleTransform(size / 24f, size / 24f);
            if (id == "mosaic")
                using (var b = new SolidBrush(Color.FromArgb(color.A * 2 / 5, color)))
                {
                    g.FillRectangle(b, 4, 4, 8, 8);
                    g.FillRectangle(b, 12, 12, 8, 8);
                }
            using (var pen = AnnotRenderer.RoundPen(color, 2)) g.DrawPath(pen, path);
            g.Restore(state);
        }
    }

    /// <summary>SVG 路径（图标用到的 M L H V C A Z 及其相对写法）→ GraphicsPath</summary>
    internal static class SvgPath
    {
        private static readonly Regex Token = new Regex(@"[A-Za-z]|[-+]?(?:\d*\.\d+|\d+)", RegexOptions.Compiled);

        public static GraphicsPath Parse(string data)
        {
            var tokens = Token.Matches(data);
            var path = new GraphicsPath();
            float x = 0, y = 0, sx = 0, sy = 0;
            char cmd = 'M';
            int i = 0;
            Func<float> num = () => float.Parse(tokens[i++].Value, CultureInfo.InvariantCulture);
            while (i < tokens.Count)
            {
                if (char.IsLetter(tokens[i].Value[0])) cmd = tokens[i++].Value[0];
                bool rel = char.IsLower(cmd);
                float bx = rel ? x : 0, by = rel ? y : 0;
                switch (char.ToUpperInvariant(cmd))
                {
                    case 'M':
                        x = bx + num(); y = by + num();
                        path.StartFigure();
                        sx = x; sy = y;
                        cmd = rel ? 'l' : 'L'; // 后面接着的坐标是连线
                        break;
                    case 'L': path.AddLine(x, y, x = bx + num(), y = by + num()); break;
                    case 'H': path.AddLine(x, y, x = bx + num(), y); break;
                    case 'V': path.AddLine(x, y, x, y = by + num()); break;
                    case 'C':
                        path.AddBezier(x, y, bx + num(), by + num(), bx + num(), by + num(), x = bx + num(), y = by + num());
                        break;
                    case 'A':
                        float radius = num();
                        num(); num(); // 图标里的弧都是正圆：ry = rx，不旋转
                        bool large = num() != 0, sweep = num() != 0;
                        Arc(path, x, y, x = bx + num(), y = by + num(), radius, large, sweep);
                        break;
                    case 'Z': path.CloseFigure(); x = sx; y = sy; break;
                    default: throw new FormatException("svg path: " + cmd);
                }
            }
            return path;
        }

        private static void Arc(GraphicsPath path, float x1, float y1, float x2, float y2, double r, bool large, bool sweep)
        {
            double dx = x2 - x1, dy = y2 - y1, d = Math.Sqrt(dx * dx + dy * dy);
            if (d < 1e-6) return;
            r = Math.Max(r, d / 2);
            double h = Math.Sqrt(Math.Max(0, r * r - d * d / 4)) * (large == sweep ? -1 : 1);
            double cx = (x1 + x2) / 2.0 - h * dy / d, cy = (y1 + y2) / 2.0 + h * dx / d;
            double a1 = Math.Atan2(y1 - cy, x1 - cx), a2 = Math.Atan2(y2 - cy, x2 - cx), a = a2 - a1;
            if (sweep && a < 0) a += Math.PI * 2;
            if (!sweep && a > 0) a -= Math.PI * 2;
            path.AddArc((float)(cx - r), (float)(cy - r), (float)(r * 2), (float)(r * 2), (float)(a1 * 180 / Math.PI), (float)(a * 180 / Math.PI));
        }
    }
}
