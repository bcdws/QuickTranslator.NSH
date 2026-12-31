// 界面主题（旧版 Themes/Dark.xaml、Light.xaml、Pink.xaml）：
//   跟随系统 / 亮色 / 暗色 用 nsh.json 的主题 + setColorScheme；
//   粉色是另一套令牌（淡粉背景、玫红强调），用 setTheme 整体替换，固定为亮色外观。
// 令牌名与 nsh.json 完全一致，组件不用关心当前是哪套主题。
import { computed, effect, setColorScheme, setTheme, type Theme } from "nsh";
import { settings, type ThemeName } from "./settings";

const PINK_COLORS: Record<string, string> = {
  background: "#fdf1f5",
  foreground: "#3b1d2a",
  card: "#ffffff",
  "card-foreground": "#3b1d2a",
  popover: "#fffafc",
  "popover-foreground": "#3b1d2a",
  primary: "#e6336e",
  "primary-foreground": "#ffffff",
  secondary: "#e6336e1f",
  "secondary-foreground": "#3b1d2a",
  muted: "#be185d14",
  "muted-foreground": "#8a5a6e",
  accent: "#be185d1a",
  "accent-foreground": "#3b1d2a",
  destructive: "#ff3b30",
  "destructive-foreground": "#ffffff",
  border: "#be185d26",
  input: "#be185d29",
  ring: "#e6336e73",
  highlight: "#c2185b",
  success: "#5b3a48",
  warning: "#a86e00",
  mask: "#f5d0dc",
  shadow: "#be185d24",
  scrim: "#3b1d2a40",
  glass: "#ffffffb3",
  "glass-edge": "#ffffffe6",
  fill: "#be185d1f",
  thumb: "#ffffff",
  segment: "#ffffff",
  on: "#e6336e",
  "on-thumb": "#ffffff",
  "stage-learning": "#8a3a5a",
  "stage-mastered": "#c78500",
  star: "#f2a516",
  paper: "#fffafb",
  ink: "#3b1d2a",
  "ink-muted": "#8a5a6e",
  rule: "#3b1d2a1a",
  grid: "#3b1d2a0a",
  grain: "#a8325f00",
};

const PINK: Theme = {
  cssVars: {
    theme: { radius: "0.375rem", "radius-lg": "0.625rem", "radius-sm": "0.25rem" },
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
  const theme = computed(() => settings().theme);
  effect(() => applyTheme(theme()));
}

export const THEME_OPTIONS: { value: ThemeName; label: string }[] = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "亮色" },
  { value: "dark", label: "暗色" },
  { value: "pink", label: "粉色" },
];
