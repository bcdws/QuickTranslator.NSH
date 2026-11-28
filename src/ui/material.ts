// 材质：玻璃表面的唯一入口（DESIGN.md「材质」）。
// macOS 26 / iOS 26 起用系统的 Liquid Glass（glassEffect），其余平台退回「背景模糊 + 半透明底 + 内侧高光边 + 柔和投影」。
// 平台差异只在这里判断：NSH 的玻璃 API 以后有变化，只改这一个文件。
import { platform, token, type ViewStyle } from "nsh";

/** 系统有原生玻璃（Liquid Glass）时由系统画材质与边缘，app 不再叠底色和高光边 */
export const nativeGlass: boolean = (() => {
  if (platform.os !== "macos" && platform.os !== "ios") return false;
  const major = Number.parseFloat(platform.version);
  return Number.isFinite(major) && major >= 26;
})();

/**
 * 玻璃的层级：
 * - `regular` 浮在内容上的面板（结果卡、标签栏、提示条）
 * - `popover` 弹层（菜单、下拉、气泡），投影更重
 */
export type GlassLevel = "regular" | "popover";

/** 玻璃的底色与高光边（class）：原生玻璃时为空 */
export function glassClass(level: GlassLevel = "regular"): string {
  if (nativeGlass) return "";
  return level === "popover"
    ? "bg-popover/90 inset-ring inset-ring-glass-edge"
    : "bg-glass inset-ring inset-ring-glass-edge";
}

/** 玻璃的材质与投影（style）。在绑定里调用：令牌随主题变化。 */
export function glassStyle(level: GlassLevel = "regular"): ViewStyle {
  const shadow = token("shadow");
  return {
    glassEffect: "regular",
    backdropFilter: "blur(24px) saturate(1.8)",
    boxShadow:
      level === "popover"
        ? [
            { x: 0, y: 1, blur: 2, spread: 0, color: shadow },
            { x: 0, y: 12, blur: 32, spread: 0, color: shadow },
          ]
        : [
            { x: 0, y: 1, blur: 1, spread: 0, color: shadow },
            { x: 0, y: 6, blur: 20, spread: 0, color: shadow },
          ],
  };
}
