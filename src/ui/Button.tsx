// 按钮：Button（文字 + 可选图标）与 IconButton（方形图标按钮），圆角统一为 radius（6）。包裹 nsh/base 的 Button，
// 外观、悬停、按压、焦点环、禁用、忙碌都在这里；页面只选 variant / size。
// 按钮族：primary 实心近黑（filled）、default 浅玻璃（bordered）、secondary 灰色填充（gray）、ghost 纯文字（plain）。
import { Text, View, type JSX } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Icon, type IconName, type IconTone } from "./Icon";
import { Tip } from "./Tooltip";
import { pressScale, pressScaleIcon } from "./motion";

// 每种按钮的 [底色, 文字, 图标]。悬停：一层淡淡的底色变化；按下：底色更深 + 整体缩小（pressScale，弹簧回弹）
const VARIANT = {
  primary: ["bg-primary hover:bg-primary/90 active:bg-primary/80", "text-primary-foreground", "onPrimary"],
  default: ["bg-card/70 inset-ring inset-ring-border shadow-xs hover:bg-card active:bg-accent", "text-foreground", "default"],
  secondary: ["bg-secondary hover:bg-fill active:bg-fill", "text-secondary-foreground", "default"],
  ghost: ["bg-transparent hover:bg-accent active:bg-fill selected:bg-accent", "text-highlight", "highlight"], // iOS 的 plain 按钮：强调色文字
} as const;

// 一个 size 同时决定高度、内边距、字号、图标与间距（desktop 紧凑：24 / 32 / 36pt）：[按钮, 文字, 图标, 图标按钮]
const SIZE = {
  sm: ["h-6 px-2 gap-1", "text-xs", "sm", "size-6"],
  md: ["h-8 px-3 gap-1.5", "text-sm", "sm", "size-8"],
  lg: ["h-9 px-4 gap-2", "text-sm", "md", "size-9"],
} as const;

const BASE = "items-center justify-center rounded-(--radius) focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

export interface ButtonProps {
  variant?: keyof typeof VARIANT;
  size?: keyof typeof SIZE;
  /** 文字前的图标 */
  icon?: IconName;
  /** 按钮文字 */
  label: string;
  disabled?: boolean;
  /** 动作进行中：略微变淡、保持尺寸、读屏播报忙碌 */
  loading?: boolean;
  /** 悬停提示（快捷键等补充信息） */
  tooltip?: string;
  accessibilityLabel?: string;
  testID?: string;
  /** 布局：由调用方给（flex-1、self-start 等），不含颜色/圆角/内边距 */
  class?: string;
  onPress?: () => void;
}

export function Button(props: ButtonProps) {
  const variant = () => VARIANT[props.variant ?? "default"];
  const size = () => SIZE[props.size ?? "md"];
  return (
    <BaseButton
      testID={props.testID}
      onPress={props.onPress}
      disabled={props.disabled}
      busy={props.loading}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      tooltip={props.tooltip ? <Tip text={props.tooltip} /> : undefined}
      class={`flex-row ${BASE} ${size()[0]} ${variant()[0]} ${pressScale} ${props.loading ? "opacity-70" : ""} ${props.class ?? ""}`}
    >
      {props.icon ? <Icon name={props.icon} size={size()[2]} tone={variant()[2]} /> : null}
      <Text class={`${size()[1]} ${props.variant === "ghost" ? "font-normal" : "font-medium"} ${variant()[1]}`} style={{ numberOfLines: 1 }}>
        {props.label}
      </Text>
    </BaseButton>
  );
}

/** 图标按钮：控件高度的正方形，没有底色 */
export function IconButton(props: {
  icon: IconName;
  /** 读屏名称，同时作为悬停提示 */
  label: string;
  size?: "sm" | "md";
  tone?: IconTone;
  selected?: boolean;
  disabled?: boolean;
  testID?: string;
  onPress?: () => void;
  /** 图标位：给定时替换 icon（用于图标切换动画） */
  children?: JSX.Element;
}) {
  const size = () => props.size ?? "md";
  return (
    <BaseButton
      testID={props.testID}
      onPress={props.onPress}
      disabled={props.disabled}
      selected={props.selected}
      accessibilityLabel={props.label}
      tooltip={<Tip text={props.label} />}
      class={`${BASE} ${SIZE[size()][3]} ${VARIANT.ghost[0]} ${pressScaleIcon}`}
    >
      {props.children ?? <Icon name={props.icon} size={size()} tone={props.tone ?? "default"} />}
    </BaseButton>
  );
}
