// 表面与展示：Surface（玻璃 / 分组卡片 / 内嵌）、Group（iOS 分组列表）、Badge、Separator、Empty、Spinner、Skeleton、Kbd、SectionTitle。
// 圆角只有三档：radius-sm 4（徽标、键位、分段里的选中块）、radius 6（控件、行）、radius-lg 10（卡片、弹层、面板）。
import { Text, View, type JSX } from "nsh";
import { Progress } from "nsh/base";
import { Icon, type IconName, type IconTone } from "./Icon";
import { glassClass, glassStyle } from "./material";
import { PaperGrain } from "./Texture";
import { TAG_FONT } from "./fonts";

/** glass：浮在内容上的面板（材质见 material.ts）；card：分组卡片的实色底；inset：一层填充色（提示条、次要信息块） */
const SURFACE = { glass: "", card: "bg-card", inset: "bg-muted" };
const PADDING = { none: "", md: "p-3" };

export function Surface(props: {
  variant: keyof typeof SURFACE;
  padding?: keyof typeof PADDING;
  class?: string;
  children?: JSX.Element;
}) {
  const glass = () => props.variant === "glass";
  return (
    <View
      class={`rounded-(--radius-lg) ${SURFACE[props.variant]} ${glass() ? glassClass() : ""} ${PADDING[props.padding ?? "md"]} ${props.class ?? ""}`}
      style={glass() ? glassStyle() : undefined}
    >
      {/* 内嵌是半透明的填充，底下的纸纹已经透出来 */}
      {props.variant === "inset" ? null : <PaperGrain class="rounded-(--radius-lg)" />}
      {props.children}
    </View>
  );
}

/** 徽标色调：中性 / 强调，以及学习阶段（新词、学习中、已掌握、常查）。[底色, 文字] */
const BADGE = {
  neutral: ["bg-fill", "text-muted-foreground"],
  primary: ["bg-primary/10", "text-foreground"],
  success: ["bg-success/15", "text-success"],
  warning: ["bg-warning/15", "text-warning"],
  new: ["bg-fill", "text-muted-foreground"],
  learning: ["bg-stage-learning/12", "text-stage-learning"],
  mastered: ["bg-stage-mastered/14", "text-stage-mastered"],
  frequent: ["bg-stage-learning/12", "text-stage-learning"],
};
export type BadgeTone = keyof typeof BADGE;

/**
 * 徽标：短状态、分类。`script` 时文字用英文标签字体 Poppins（学习阶段标签 New / Learning / Mastered），
 * 这时 accessibilityLabel 给读屏的中文名称。
 */
export function Badge(props: { label: string; tone: BadgeTone; script?: boolean; accessibilityLabel?: string }) {
  return (
    <View
      class={`h-5 flex-row items-center rounded-(--radius-sm) ${props.script ? "px-2" : "px-1.5"} ${BADGE[props.tone][0]}`}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
    >
      <Text
        class={`${props.script ? "" : "text-xs font-medium"} ${BADGE[props.tone][1]}`}
        style={props.script ? { fontFamily: TAG_FONT, fontSize: 12, lineHeight: 16, numberOfLines: 1 } : { numberOfLines: 1 }}
      >
        {props.label}
      </Text>
    </View>
  );
}

export const Separator = () => <View class="h-px bg-border" />;

/** 空状态：浮起的图标块 + 一句话 + 可选操作；tone 给图标上色 */
export function Empty(props: { icon: IconName; tone?: IconTone; title: string; description?: string; action?: JSX.Element }) {
  return (
    <View class="flex-1 items-center justify-center gap-2 p-6">
      <View class="mb-1 size-12 items-center justify-center rounded-(--radius-lg) bg-card shadow-sm inset-ring inset-ring-border">
        <Icon name={props.icon} size="lg" tone={props.tone ?? "muted"} />
      </View>
      <Text class="text-sm text-foreground text-center">{props.title}</Text>
      <If when={props.description}>
        <Text class="text-xs text-muted-foreground text-center">{props.description}</Text>
      </If>
      {props.action}
    </View>
  );
}

/** 不定进度：细条（结果卡加载、流式输出） */
export function Spinner(props: { label: string }) {
  return (
    <Progress
      indeterminate
      accessibilityLabel={props.label}
      trackClass="h-0.5 rounded-full bg-fill overflow-hidden"
      indicatorClass="w-1/3 rounded-full bg-primary"
    />
  );
}

/** 占位条：内容到达前缓慢呼吸 */
export const Skeleton = (props: { class: string }) => (
  <View class={`h-3 rounded-(--radius-sm) bg-mask animate-pulse motion-reduce:animate-none ${props.class}`} />
);

/** 键位提示 */
export function Kbd(props: { label: string }) {
  return (
    <View class="h-5 justify-center rounded-(--radius-sm) bg-fill px-1.5">
      <Text class="text-xs font-mono text-muted-foreground">{props.label}</Text>
    </View>
  );
}

/** 区块标题（读屏可跳转）；level="page" 是设置分区等整页的标题，大一档 */
export function SectionTitle(props: { title: string; level?: "page" | "section"; trailing?: JSX.Element }) {
  return (
    <View class="flex-row items-center justify-between gap-2">
      <Text role="header" class={`${props.level === "page" ? "text-lg" : "text-sm"} font-semibold text-foreground`}>
        {props.title}
      </Text>
      {props.trailing}
    </View>
  );
}

/** 确定进度：0–100（下载、复习进度） */
export function ProgressBar(props: { value: number; label: string; size?: "xs" | "sm" }) {
  const h = () => (props.size === "xs" ? "h-1" : "h-1.5");
  return (
    <Progress
      value={props.value}
      accessibilityLabel={props.label}
      trackClass={`${h()} rounded-full bg-fill overflow-hidden`}
      indicatorClass={`${h()} rounded-full bg-primary transition-all duration-360 ease-out motion-reduce:transition-none`}
    />
  );
}

/**
 * iOS 分组列表的一组：组标题（小号次要色，在卡片外）+ 实色圆角卡片 + 组说明。
 * 卡片里放 Row（或任意内容），相邻 Row 之间自动画内缩的分隔线。
 */
export function Group(props: { title?: string; footer?: string; trailing?: JSX.Element; children?: JSX.Element }) {
  return (
    <View class="gap-1.5">
      <If when={props.title || props.trailing}>
        <View class="min-h-6 flex-row items-end justify-between gap-2 px-3">
          <Text role="header" class="text-xs font-medium text-muted-foreground">
            {props.title}
          </Text>
          {props.trailing}
        </View>
      </If>
      <View class="overflow-hidden rounded-(--radius-lg) bg-card">
        <PaperGrain />
        {/* 单独一层：Row 靠 first: 判断自己是不是第一行 */}
        <View>{props.children}</View>
      </View>
      <If when={props.footer}>
        <Text class="px-3 text-xs text-muted-foreground">{props.footer}</Text>
      </If>
    </View>
  );
}

/** 控件的说明；有错误时换成错误 */
export function Hint(props: { error?: string; text?: string }) {
  return (
    <If when={props.error || props.text}>
      <Text class={`text-xs ${props.error ? "text-destructive" : "text-muted-foreground"}`}>{props.error || props.text}</Text>
    </If>
  );
}

/**
 * 分组里的一行：左边标签（可带说明），右边控件；`stacked` 时控件在标签下方占满一行（多行输入、长列表）。
 * 第一行之外的行顶部有一条从内容起点开始的分隔线（iOS 的内缩分隔线）。
 */
export function Row(props: {
  label?: string;
  description?: string;
  error?: string;
  stacked?: boolean;
  testID?: string;
  children?: JSX.Element;
}) {
  return (
    <View testID={props.testID} class="ms-3 border-t border-border first:border-t-0">
      <View class="gap-2 py-2.5 pe-3" classList={{ "flex-row items-center": !props.stacked }}>
        <If when={props.label}>
          <View class="min-w-0 gap-0.5" classList={{ "flex-1": !props.stacked }}>
            <Text class="text-sm text-foreground">{props.label}</Text>
            <Hint error={props.error} text={props.description} />
          </View>
        </If>
        {props.children}
      </View>
    </View>
  );
}
