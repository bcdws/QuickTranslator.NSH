// 界面主题（旧版 Themes/Dark.xaml、Light.xaml、Pink.xaml）：
//   跟随系统 / 亮色 / 暗色 用 nsh.json 的主题 + setColorScheme；
//   粉色是另一套令牌（淡粉背景、玫红强调），用 setTheme 整体替换，固定为亮色外观。
// 令牌名与 nsh.json 完全一致，组件不用关心当前是哪套主题。
import { effect, setColorScheme, setTheme, type Theme } from "nsh";
import { settings, type ThemeName } from "./settings";

const PINK_COLORS: Record<string, string> = {
  background: "#fff1f5",
  foreground: "#3b1d2a",
  card: "#ffffffc4",
  "card-foreground": "#3b1d2a",
  popover: "#fff8fa",
  "popover-foreground": "#3b1d2a",
  primary: "#db2777",
  "primary-foreground": "#ffffff",
  secondary: "#fbe4ec",
  "secondary-foreground": "#3b1d2a",
  muted: "#fce7ef",
  "muted-foreground": "#8a5a6e",
  accent: "#fad4e2",
  "accent-foreground": "#3b1d2a",
  destructive: "#dc2626",
  "destructive-foreground": "#ffffff",
  border: "#be185d1f",
  input: "#be185d2e",
  ring: "#db277773",
  highlight: "#be185d",
  success: "#15803d",
  warning: "#b45309",
  mask: "#f5c6d6",
  shadow: "#be185d1f",
  scrim: "#3b1d2a40",
};

const PINK: Theme = {
  cssVars: {
    theme: { radius: "0.5rem", "radius-lg": "0.75rem", "radius-sm": "0.25rem" },
    light: PINK_COLORS,
    dark: PINK_COLORS,
  },
};

export function applyTheme(name: ThemeName): void {
  if (name === "pink") {
    setTheme(PINK);
    setColorScheme("light");
    return;
  }
  setTheme(null);
  setColorScheme(name === "system" ? "system" : name);
}

/** 设置里的主题变化即时生效 */
export function watchTheme(): void {
  effect(() => applyTheme(settings().theme));
}

export const THEME_OPTIONS: { value: ThemeName; label: string }[] = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "亮色" },
  { value: "dark", label: "暗色" },
  { value: "pink", label: "粉色" },
];
