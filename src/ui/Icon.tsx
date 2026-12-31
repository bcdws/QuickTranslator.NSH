// 图标：唯一的图标入口。Lucide（ISC）SVG 资源，按尺寸刻度绘制，颜色来自主题令牌（tintColor）。
// 不用文字字符或 emoji 充当图标。
import { Image, token } from "nsh";
import ellipsis from "./icons/ellipsis.svg";
import bookOpen from "./icons/book-open.svg";
import check from "./icons/check.svg";
import chevronDown from "./icons/chevron-down.svg";
import circleAlert from "./icons/circle-alert.svg";
import circleCheck from "./icons/circle-check-big.svg";
import copy from "./icons/copy.svg";
import download from "./icons/download.svg";
import externalLink from "./icons/external-link.svg";
import eye from "./icons/eye.svg";
import eyeOff from "./icons/eye-off.svg";
import filter from "./icons/filter.svg";
import flame from "./icons/flame.svg";
import folderOpen from "./icons/folder-open.svg";
import history from "./icons/history.svg";
import info from "./icons/info.svg";
import languages from "./icons/languages.svg";
import pin from "./icons/pin.svg";
import pinFill from "./icons/pin-fill.svg";
import refresh from "./icons/refresh-cw.svg";
import repeat from "./icons/repeat.svg";
import rotateCcw from "./icons/rotate-ccw.svg";
import search from "./icons/search.svg";
import settings from "./icons/settings.svg";
import sparkles from "./icons/sparkles.svg";
import star from "./icons/star.svg";
import starFill from "./icons/star-fill.svg";
import trash from "./icons/trash-2.svg";
import volume from "./icons/volume-2.svg";
import x from "./icons/x.svg";

const ICONS = {
  ellipsis, bookOpen, check, chevronDown, circleAlert, circleCheck, copy, download, externalLink, eye,
  eyeOff, filter, flame, folderOpen, history, info, languages, pin, pinFill, refresh, repeat, rotateCcw,
  search, settings, sparkles, star, starFill, trash, volume, x,
};

export type IconName = keyof typeof ICONS;

/** 语义色调 → 主题令牌 */
const TONES = {
  default: "foreground",
  muted: "muted-foreground",
  primary: "primary",
  onPrimary: "primary-foreground",
  highlight: "highlight",
  destructive: "destructive",
  onDestructive: "destructive-foreground",
  success: "success",
  star: "star",
  amber: "stage-mastered",
} as const;
export type IconTone = keyof typeof TONES;

/** 尺寸刻度：sm 14 / md 16 / lg 20 */
export type IconSize = "sm" | "md" | "lg";

const SIZE_CLASS: Record<IconSize, string> = { sm: "size-3.5", md: "size-4", lg: "size-5" };

export function Icon(props: { name: IconName; size?: IconSize; tone?: IconTone }) {
  return (
    <Image
      src={ICONS[props.name]}
      class={SIZE_CLASS[props.size ?? "md"]}
      style={{ tintColor: token(TONES[props.tone ?? "default"]) }}
      accessibilityElementsHidden
    />
  );
}
