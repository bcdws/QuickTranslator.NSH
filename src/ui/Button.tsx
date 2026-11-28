// 按钮：Button（文字 + 可选图标）与 IconButton（方形图标按钮）。包裹 nsh/base 的 Button，
// 外观、悬停、按压、焦点环、禁用、忙碌都在这里；页面只选 variant / size。
import { Text, View, type JSX } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Icon, type IconName, type IconTone } from "./Icon";
import { Tip } from "./Tooltip";
import { hoverTransition, pressScale, pressScaleIcon } from "./motion";

export type ButtonVariant = "primary" | "default" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: "bg-primary hover:bg-primary/90 active:bg-primary/80",
  default: "border border-input bg-card hover:bg-accent active:bg-accent/80",
  secondary: "bg-secondary hover:bg-accent active:bg-accent/80",
  ghost: "bg-transparent hover:bg-accent/70 active:bg-accent selected:bg-accent",
  danger: "bg-destructive hover:bg-destructive/90 active:bg-destructive/80",
};

const TEXT_CLASS: Record<ButtonVariant, string> = {
  primary: "text-primary-foreground",
  default: "text-foreground",
  secondary: "text-secondary-foreground",
  ghost: "text-foreground",
  danger: "text-destructive-foreground",
};

const ICON_TONE: Record<ButtonVariant, IconTone> = {
  primary: "onPrimary",
  default: "default",
  secondary: "default",
  ghost: "default",
  danger: "onDestructive",
};

// 一个 size 同时决定高度、内边距、字号、图标与间距（desktop：24 / 32 / 36pt）
const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: "h-6 px-2 gap-1 rounded-(--radius-sm)",
  md: "h-8 px-3 gap-1.5 rounded-(--radius)",
  lg: "h-9 px-4 gap-2 rounded-(--radius)",
};
const TEXT_SIZE: Record<ButtonSize, string> = { sm: "text-xs", md: "text-sm", lg: "text-sm" };

const FOCUS = "focus-visible:ring-2 focus-visible:ring-ring";
const DISABLED = "disabled:opacity-50";

export interface ButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** 文字前的图标 */
  icon?: IconName;
  /** 按钮文字 */
  label: string;
  disabled?: boolean;
  /** 动作进行中：略微变淡、保持尺寸、读屏播报忙碌 */
  loading?: boolean;
  selected?: boolean;
  /** 悬停提示（快捷键等补充信息） */
  tooltip?: string;
  accessibilityLabel?: string;
  testID?: string;
  /** 布局：由调用方给（flex-1、self-start 等），不含颜色/圆角/内边距 */
  class?: string;
  onPress?: () => void;
}

export function Button(props: ButtonProps) {
  const variant = () => props.variant ?? "default";
  const size = () => props.size ?? "md";
  return (
    <BaseButton
      testID={props.testID}
      onPress={props.onPress}
      disabled={props.disabled}
      busy={props.loading}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      tooltip={props.tooltip ? <Tip text={props.tooltip} /> : undefined}
      class={`flex-row items-center justify-center ${SIZE_CLASS[size()]} ${VARIANT_CLASS[variant()]} ${hoverTransition} ${pressScale} ${FOCUS} ${DISABLED} ${props.loading ? "opacity-70" : ""} ${props.class ?? ""}`}
    >
      {props.icon ? <Icon name={props.icon} size={size() === "lg" ? "md" : "sm"} tone={ICON_TONE[variant()]} /> : null}
      <Text class={`${TEXT_SIZE[size()]} font-medium ${TEXT_CLASS[variant()]}`} style={{ numberOfLines: 1 }}>
        {props.label}
      </Text>
    </BaseButton>
  );
}

export interface IconButtonProps {
  icon: IconName;
  /** 读屏名称，同时作为悬停提示 */
  label: string;
  variant?: Exclude<ButtonVariant, "danger">;
  size?: ButtonSize;
  tone?: IconTone;
  selected?: boolean;
  disabled?: boolean;
  /** 不显示悬停提示（标签已在旁边可见时） */
  noTooltip?: boolean;
  testID?: string;
  class?: string;
  onPress?: () => void;
  /** 图标位：给定时替换 icon（用于图标切换动画） */
  children?: JSX.Element;
}

// 图标按钮是控件高度的正方形
const ICON_BOX: Record<ButtonSize, string> = {
  sm: "size-6 rounded-(--radius-sm)",
  md: "size-8 rounded-(--radius)",
  lg: "size-9 rounded-(--radius)",
};

export function IconButton(props: IconButtonProps) {
  const variant = () => props.variant ?? "ghost";
  const size = () => props.size ?? "md";
  return (
    <BaseButton
      testID={props.testID}
      onPress={props.onPress}
      disabled={props.disabled}
      selected={props.selected}
      accessibilityLabel={props.label}
      tooltip={props.noTooltip ? undefined : <Tip text={props.label} />}
      class={`items-center justify-center ${ICON_BOX[size()]} ${VARIANT_CLASS[variant()]} ${hoverTransition} ${pressScaleIcon} ${FOCUS} ${DISABLED} ${props.class ?? ""}`}
    >
      {props.children ?? (
        <Icon name={props.icon} size={size() === "lg" ? "lg" : size() === "sm" ? "sm" : "md"} tone={props.tone ?? ICON_TONE[variant()]} />
      )}
    </BaseButton>
  );
}

/** 一组按钮之间的间距容器（同尺寸） */
export function ButtonRow(props: { children?: JSX.Element; class?: string }) {
  return <View class={`flex-row items-center gap-2 ${props.class ?? ""}`}>{props.children}</View>;
}
