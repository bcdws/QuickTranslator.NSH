// 选择类控件：Switch、Slider、Select、Segmented（单选分段）、Tabs（顶部 / 筛选标签）、SideTabs（左侧导航）。
// 每个都包裹 nsh/base 的同名元素，样式与状态在这里。
// iOS 的手感：开关滑块、分段与标签的选中块都是「一块」在弹簧上滑过去（Tabs 的 indicator 由 NSH 原生弹簧驱动）。
import { Scroll, Text, View, type JSX } from "nsh";
import { Select as BaseSelect, Slider as BaseSlider, Switch as BaseSwitch, Tab, Tabs as BaseTabs } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { glassClass, glassStyle } from "./material";
import { hoverTransition, popupEnding, popupStarting, popupTransition, pressScale, springMove } from "./motion";

const FOCUS = "focus-visible:ring-2 focus-visible:ring-ring";

// ---------- Switch ----------

export function Switch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  /** 没有可见标签时给读屏的名称 */
  accessibilityLabel?: string;
  disabled?: boolean;
  testID?: string;
}) {
  // iOS 的比例（约 1.65 : 1），按桌面紧凑档缩小：24 × 40pt，白色滑块带投影，打开时轨道为 on 色
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      onChange={(e) => props.onChange(e.checked)}
      class="flex-row items-center gap-2 disabled:opacity-50"
      trackClass={`h-6 w-10 rounded-full bg-fill p-0.5 transition-colors duration-180 ease-out checked:bg-on ${FOCUS} motion-reduce:transition-none`}
      thumbClass={`size-5 rounded-full bg-thumb shadow-sm checked:translate-x-4 checked:bg-on-thumb active:scale-x-110 ${springMove}`}
    >
      {props.label ? <Text class="text-sm text-foreground">{props.label}</Text> : null}
    </BaseSwitch>
  );
}

// ---------- Slider ----------

export function Slider(props: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  onChangeEnd?: (value: number) => void;
  accessibilityLabel: string;
  testID?: string;
  class?: string;
}) {
  return (
    <BaseSlider
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      value={props.value}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      onChange={(e) => props.onChange(e.value as number)}
      onChangeEnd={(e) => props.onChangeEnd?.(e.value as number)}
      class={`h-6 justify-center ${props.class ?? ""}`}
      trackClass="h-6 justify-center"
      indicatorClass="h-1 rounded-full bg-fill"
      rangeClass="rounded-full bg-primary"
      thumbClass={`size-5 rounded-full bg-thumb shadow-md inset-ring inset-ring-border ${FOCUS} active:scale-110 ${springMove}`}
    />
  );
}

// ---------- Select ----------

export interface SelectOption {
  value: string;
  label: string;
}

/** 弹层（下拉、菜单）的统一外观：玻璃、大圆角、内边距 4（行圆角 = 外圆角 − 4，同心） */
export const POPUP_CLASS = `rounded-(--radius-lg) p-1 ${popupTransition}`;
export const POPUP_ITEM = "h-7 flex-row items-center gap-2 rounded-(--radius) px-2.5";

export function Select(props: {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  testID?: string;
  class?: string;
}) {
  const current = () => props.options.find((o) => o.value === props.value)?.label ?? "";
  return (
    <BaseSelect
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      items={props.options.map((o) => ({ value: o.value, title: o.label }))}
      value={props.value}
      onChange={(e) => {
        if (e.value) props.onChange(e.value);
      }}
      class={`h-8 flex-row items-center justify-between gap-2 rounded-(--radius) bg-card/70 px-3 shadow-xs inset-ring inset-ring-border hover:bg-card ${FOCUS} ${hoverTransition} ${props.class ?? ""}`}
      trigger={
        <View class="flex-1 flex-row items-center justify-between gap-2">
          <Text class="text-sm text-foreground" style={{ numberOfLines: 1 }}>
            {current()}
          </Text>
          <Icon name="chevronDown" size="sm" tone="muted" />
        </View>
      }
      cover={false}
      popupClass={`${POPUP_CLASS} ${glassClass("popover")}`}
      popupStyle={glassStyle("popover")}
      popupStartingClass={popupStarting}
      popupEndingClass={popupEnding}
      itemClass={`${POPUP_ITEM} text-sm text-popover-foreground focus:bg-accent selected:font-semibold`}
    />
  );
}

// ---------- Segmented（单选分段：iOS 的分段控件） ----------

export function Segmented(props: {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  size?: "sm" | "md";
  testID?: string;
}) {
  // 胶囊轨道 + 一块白色选中块在弹簧上滑到所选项（Tabs 的原生 indicator）
  return (
    <BaseTabs
      testID={props.testID}
      orientation="horizontal"
      accessibilityLabel={props.accessibilityLabel}
      class="flex-row self-start rounded-(--radius) bg-fill p-0.5"
      indicatorClass="inset-y-0.5 rounded-(--radius-sm) bg-segment shadow-sm"
    >
      <Each of={props.options} key={(o) => o.value}>
        {(o) => (
          <Tab
            selected={props.value === o().value}
            onPress={() => props.onChange(o().value)}
            accessibilityLabel={o().label}
            class={`${props.size === "sm" ? "h-6 px-2.5" : "h-7 px-3.5"} min-w-9 items-center justify-center rounded-(--radius-sm) ${FOCUS} ${pressScale}`}
          >
            <Text
              class={`${props.size === "sm" ? "text-xs" : "text-sm"}`}
              classList={{
                "text-foreground font-medium": props.value === o().value,
                "text-muted-foreground": props.value !== o().value,
              }}
            >
              {o().label}
            </Text>
          </Tab>
        )}
      </Each>
    </BaseTabs>
  );
}

// ---------- SideTabs（左侧导航：选中行是浮起的白色卡片 + 柔和投影，文字保持正文色） ----------

export function SideTabs(props: {
  options: (TabOption & { icon?: IconName; status?: string })[];
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
}) {
  return (
    <BaseTabs
      orientation="vertical"
      accessibilityLabel={props.accessibilityLabel}
      class="gap-0.5"
      indicatorClass="inset-x-0 rounded-(--radius) bg-card shadow-sm"
    >
      <Each of={props.options} key={(o) => o.value}>
        {(o) => (
          <Tab
            testID={`nav-${o().value}`}
            selected={props.value === o().value}
            onPress={() => props.onChange(o().value)}
            class={`h-8 flex-row items-center gap-2 rounded-(--radius) px-2.5 ${FOCUS} ${hoverTransition}`}
            classList={{ "hover:bg-accent": props.value !== o().value }}
          >
            {o().icon ? <Icon name={o().icon!} size="sm" tone={props.value === o().value ? "default" : "muted"} /> : null}
            <Text
              class="text-sm"
              classList={{
                "font-medium text-foreground": props.value === o().value,
                "text-foreground": props.value !== o().value,
              }}
            >
              {o().label}
            </Text>
            <If when={o().status}>
              <Text class="flex-1 text-right text-xs text-warning">{o().status}</Text>
            </If>
          </Tab>
        )}
      </Each>
    </BaseTabs>
  );
}

// ---------- Tabs（标签：segmented 为胶囊轨道 + 白色滑块；plain 为无轨道、浅色滑块的筛选标签） ----------

export interface TabOption {
  value: string;
  label: string;
  /** 标签后的计数 */
  count?: number;
}

export function Tabs(props: {
  options: TabOption[];
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  /** segmented：主分区切换（胶囊轨道）；plain：同一页里的筛选（默认） */
  variant?: "segmented" | "plain";
  trailing?: JSX.Element;
}) {
  const segmented = () => props.variant === "segmented";
  const list = () => (
    <BaseTabs
      orientation="horizontal"
      accessibilityLabel={props.accessibilityLabel}
      class={segmented() ? "flex-row self-center rounded-(--radius) bg-fill p-0.5" : "flex-row gap-0.5"}
      indicatorClass={segmented() ? "inset-y-0.5 rounded-(--radius-sm) bg-segment shadow-sm" : "inset-y-0 rounded-(--radius) bg-card shadow-sm"}
    >
      <Each of={props.options} key={(o) => o.value}>
        {(o) => (
          <Tab
            selected={props.value === o().value}
            onPress={() => props.onChange(o().value)}
            class={`flex-row items-center justify-center gap-1.5 ${segmented() ? "h-7 px-4 rounded-(--radius-sm)" : "h-7 px-2.5 rounded-(--radius)"} ${FOCUS} ${pressScale}`}
          >
            <Text
              class="text-sm"
              classList={{
                "font-medium text-foreground": props.value === o().value,
                "text-muted-foreground": props.value !== o().value,
              }}
            >
              {o().label}
            </Text>
            <If when={o().count !== undefined}>
              <Text class="text-xs text-muted-foreground tabular-nums">{o().count}</Text>
            </If>
          </Tab>
        )}
      </Each>
    </BaseTabs>
  );
  return (
    <View class="flex-row items-center gap-2">
      {/* 筛选标签放不下时横向滚动（窗口最窄 360pt），不压到尾部操作上 */}
      <If when={segmented()} else={<Scroll horizontal scrollbar={false} class="min-w-0 flex-1">{list()}</Scroll>}>
        {list()}
      </If>
      {props.trailing}
    </View>
  );
}
