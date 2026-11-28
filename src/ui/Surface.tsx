// 表面与展示：Surface（卡片 / 玻璃 / 内嵌）、Badge、Separator、Empty、Spinner、Skeleton、Kbd、SectionTitle。
import { Text, token, View, type JSX } from "nsh";
import { Progress } from "nsh/base";
import { Icon, type IconName } from "./Icon";

export type SurfaceVariant = "glass" | "card" | "inset";

const SURFACE: Record<SurfaceVariant, string> = {
  // 玻璃：半透明卡底 + 背后模糊 + 细边（浮在内容上的结果卡、弹框）
  glass: "rounded-(--radius-lg) border border-border bg-card",
  card: "rounded-(--radius-lg) border border-border bg-card",
  inset: "rounded-(--radius) bg-muted",
};

export function Surface(props: {
  variant?: SurfaceVariant;
  /** 内边距档位：sm 8 / md 12 / lg 16 */
  padding?: "none" | "sm" | "md" | "lg";
  class?: string;
  testID?: string;
  children?: JSX.Element;
}) {
  const pad = () => ({ none: "", sm: "p-2", md: "p-3", lg: "p-4" })[props.padding ?? "md"];
  const glass = () => (props.variant ?? "card") === "glass";
  return (
    <View
      testID={props.testID}
      class={`${SURFACE[props.variant ?? "card"]} ${pad()} ${props.class ?? ""}`}
      style={
        glass()
          ? {
              backdropFilter: "blur(16px)",
              boxShadow: [{ x: 0, y: 6, blur: 24, spread: 0, color: token("shadow") }],
            }
          : undefined
      }
    >
      {props.children}
    </View>
  );
}

export type BadgeTone = "neutral" | "primary" | "success" | "warning";

const BADGE: Record<BadgeTone, string> = {
  neutral: "bg-muted",
  primary: "bg-primary/15",
  success: "bg-success/15",
  warning: "bg-warning/15",
};
const BADGE_TEXT: Record<BadgeTone, string> = {
  neutral: "text-muted-foreground",
  primary: "text-highlight",
  success: "text-success",
  warning: "text-warning",
};

export function Badge(props: { label: string; tone?: BadgeTone }) {
  return (
    <View class={`h-5 justify-center rounded-(--radius-sm) px-1.5 ${BADGE[props.tone ?? "neutral"]}`}>
      <Text class={`text-xs ${BADGE_TEXT[props.tone ?? "neutral"]}`} style={{ numberOfLines: 1 }}>
        {props.label}
      </Text>
    </View>
  );
}

export function Separator(props: { vertical?: boolean }) {
  return <View class={props.vertical ? "w-px self-stretch bg-border" : "h-px bg-border"} />;
}

/** 空状态：图标 + 一句话 + 可选操作 */
export function Empty(props: { icon?: IconName; title: string; description?: string; action?: JSX.Element }) {
  return (
    <View class="flex-1 items-center justify-center gap-2 p-6">
      {props.icon ? <Icon name={props.icon} size="lg" tone="muted" /> : null}
      <Text class="text-sm text-foreground text-center">{props.title}</Text>
      <If when={props.description}>
        <Text class="text-xs text-muted-foreground text-center">{props.description}</Text>
      </If>
      {props.action}
    </View>
  );
}

/** 不定进度：细条（结果卡加载、流式输出） */
export function Spinner(props: { label?: string }) {
  return (
    <Progress
      indeterminate
      accessibilityLabel={props.label ?? "加载中"}
      trackClass="h-0.5 rounded-full bg-border overflow-hidden"
      indicatorClass="w-1/3 rounded-full bg-primary"
    />
  );
}

/** 占位条：内容到达前缓慢呼吸 */
export function Skeleton(props: { class?: string }) {
  return <View class={`h-3 rounded-(--radius-sm) bg-mask animate-pulse motion-reduce:animate-none ${props.class ?? ""}`} />;
}

/** 键位提示 */
export function Kbd(props: { label: string }) {
  return (
    <View class="h-5 justify-center rounded-(--radius-sm) border border-border bg-muted px-1">
      <Text class="text-xs font-mono text-muted-foreground">{props.label}</Text>
    </View>
  );
}

/** 区块标题（读屏可跳转） */
export function SectionTitle(props: { title: string; trailing?: JSX.Element }) {
  return (
    <View class="flex-row items-center justify-between gap-2">
      <Text role="header" class="text-sm font-semibold text-foreground">
        {props.title}
      </Text>
      {props.trailing}
    </View>
  );
}

/** 确定进度：0–100（下载等） */
export function ProgressBar(props: { value: number; label: string }) {
  return (
    <Progress
      value={props.value}
      accessibilityLabel={props.label}
      trackClass="h-1.5 rounded-full bg-input overflow-hidden"
      indicatorClass="h-1.5 rounded-full bg-primary transition-all duration-180 ease-out motion-reduce:transition-none"
    />
  );
}
