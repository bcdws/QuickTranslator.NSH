// 图标：唯一的图标入口。Lucide（ISC）SVG 资源，按尺寸刻度绘制，颜色来自主题令牌（tintColor）。
// 不用文字字符或 emoji 充当图标。
import { Image, token } from "nsh";
import arrowLeft from "./icons/arrow-left.svg";
import arrowUp from "./icons/arrow-up.svg";
import arrowDown from "./icons/arrow-down.svg";
import gripVertical from "./icons/grip-vertical.svg";
import ellipsis from "./icons/ellipsis.svg";
import bookOpen from "./icons/book-open.svg";
import bookmark from "./icons/bookmark.svg";
import check from "./icons/check.svg";
import chevronDown from "./icons/chevron-down.svg";
import chevronLeft from "./icons/chevron-left.svg";
import chevronRight from "./icons/chevron-right.svg";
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
import listChecks from "./icons/list-checks.svg";
import pause from "./icons/pause.svg";
import pin from "./icons/pin.svg";
import pinFill from "./icons/pin-fill.svg";
import pinOff from "./icons/pin-off.svg";
import play from "./icons/play.svg";
import plus from "./icons/plus.svg";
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
  arrowLeft,
  arrowUp,
  arrowDown,
  gripVertical,
  ellipsis,
  bookOpen,
  bookmark,
  check,
  chevronDown,
  chevronLeft,
  chevronRight,
  circleAlert,
  circleCheck,
  copy,
  download,
  externalLink,
  eye,
  eyeOff,
  filter,
  flame,
  folderOpen,
  history,
  info,
  languages,
  listChecks,
  pause,
  pin,
  pinFill,
  pinOff,
  play,
  plus,
  refresh,
  repeat,
  rotateCcw,
  search,
  settings,
  sparkles,
  star,
  starFill,
  trash,
  volume,
  x,
};

export type IconName = keyof typeof ICONS;

/** 语义色调：都映射到主题令牌 */
export type IconTone =
  | "default"
  | "muted"
  | "primary"
  | "onPrimary"
  | "highlight"
  | "destructive"
  | "onDestructive"
  | "warning"
  | "success"
  | "star"
  | "amber";

/** 尺寸刻度：sm 14 / md 16 / lg 20 */
export type IconSize = "sm" | "md" | "lg";

const SIZE_CLASS: Record<IconSize, string> = { sm: "size-3.5", md: "size-4", lg: "size-5" };

export function toneColor(tone: IconTone): string {
  switch (tone) {
    case "muted":
      return token("muted-foreground");
    case "primary":
      return token("primary");
    case "onPrimary":
      return token("primary-foreground");
    case "highlight":
      return token("highlight");
    case "destructive":
      return token("destructive");
    case "onDestructive":
      return token("destructive-foreground");
    case "warning":
      return token("warning");
    case "success":
      return token("success");
    case "star":
      return token("star");
    case "amber":
      return token("stage-mastered");
    default:
      return token("foreground");
  }
}

export function Icon(props: { name: IconName; size?: IconSize; tone?: IconTone }) {
  return (
    <Image
      src={ICONS[props.name]}
      class={SIZE_CLASS[props.size ?? "md"]}
      style={{ tintColor: toneColor(props.tone ?? "default") }}
      accessibilityElementsHidden
    />
  );
}
