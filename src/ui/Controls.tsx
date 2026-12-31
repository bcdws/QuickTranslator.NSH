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
  accessibilityLabel: string;
  testID?: string;
}) {
  // iOS 的比例（约 1.65 : 1），按桌面紧凑档缩小：24 × 40pt，白色滑块带投影，打开时轨道为 on 色
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(e) => props.onChange(e.checked)}
      class="flex-row items-center"
      trackClass={`h-6 w-10 rounded-full bg-fill p-0.5 transition-colors duration-180 ease-out checked:bg-on ${FOCUS} motion-reduce:transition-none`}
      thumbClass={`size-5 rounded-full bg-thumb shadow-sm checked:translate-x-4 checked:bg-on-thumb active:scale-x-110 ${springMove}`}
    />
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

// ---------- 标签类：Segmented、SideTabs、Tabs ----------
// 选中块由 Tabs 的原生 indicator 在弹簧上滑过去；四种外观只是类名不同。

export interface TabOption extends SelectOption {
  icon?: IconName;
  /** 标签后的计数 */
  count?: number;
  /** 行尾的状态文字 */
  status?: string;
}

const PILL = { rail: "flex-row rounded-(--radius) bg-fill p-0.5", block: "inset-y-0.5 rounded-(--radius-sm) bg-segment shadow-sm" };
const TAB_LOOK = {
  /** 胶囊轨道 + 白色选中块：主分区切换 */
  segmented: { ...PILL, rail: `${PILL.rail} self-center`, tab: `h-7 px-4 rounded-(--radius-sm) ${pressScale}`, text: "text-sm" },
  /** 同上，用在表单里：靠左，sm 小一档 */
  field: { ...PILL, rail: `${PILL.rail} self-start`, tab: `h-7 min-w-9 px-3.5 rounded-(--radius-sm) ${pressScale}`, text: "text-sm" },
  fieldSm: { ...PILL, rail: `${PILL.rail} self-start`, tab: `h-6 min-w-9 px-2.5 rounded-(--radius-sm) ${pressScale}`, text: "text-xs" },
  /** 无轨道、浅色选中块的筛选标签 */
  plain: {
    rail: "flex-row gap-0.5", block: "inset-y-0 rounded-(--radius) bg-card shadow-sm",
    tab: `h-7 px-2.5 rounded-(--radius) ${pressScale}`, text: "text-sm",
  },
  /** 左侧导航：选中行是浮起的白色卡片，文字保持正文色 */
  side: {
    rail: "gap-0.5", block: "inset-x-0 rounded-(--radius) bg-card shadow-sm",
    tab: `h-8 gap-2 rounded-(--radius) px-2.5 ${hoverTransition}`, text: "text-sm",
  },
};

interface TabBarProps {
  options: TabOption[];
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  testID?: string;
}

function TabBar(props: TabBarProps & { look: keyof typeof TAB_LOOK }) {
  const look = TAB_LOOK[props.look];
  const side = props.look === "side";
  return (
    <BaseTabs
      testID={props.testID}
      orientation={side ? "vertical" : "horizontal"}
      accessibilityLabel={props.accessibilityLabel}
      class={look.rail}
      indicatorClass={look.block}
    >
      <Each of={props.options} key={(o) => o.value}>
        {(o) => {
          const selected = () => props.value === o().value;
          return (
            <Tab
              testID={side ? `nav-${o().value}` : undefined}
              selected={selected()}
              onPress={() => props.onChange(o().value)}
              accessibilityLabel={o().count === undefined ? o().label : undefined}
              class={`flex-row items-center ${side ? "" : "justify-center gap-1.5"} ${FOCUS} ${look.tab}`}
              classList={{ "hover:bg-accent": side && !selected() }}
            >
              {o().icon ? <Icon name={o().icon!} size="sm" tone={selected() ? "default" : "muted"} /> : null}
              <Text
                class={look.text}
                classList={{
                  "font-medium text-foreground": selected(),
                  "text-foreground": side && !selected(),
                  "text-muted-foreground": !side && !selected(),
                }}
              >
                {o().label}
              </Text>
              <If when={o().count !== undefined}>
                <Text class="text-xs text-muted-foreground tabular-nums">{o().count}</Text>
              </If>
              <If when={o().status}>
                <Text class="flex-1 text-right text-xs text-warning">{o().status}</Text>
              </If>
            </Tab>
          );
        }}
      </Each>
    </BaseTabs>
  );
}

/** 表单里的单选分段 */
export const Segmented = (props: TabBarProps & { size?: "sm" }) => <TabBar {...props} look={props.size === "sm" ? "fieldSm" : "field"} />;

/** 左侧导航 */
export const SideTabs = (props: TabBarProps) => <TabBar {...props} look="side" />;

/** 顶部标签。segmented：主分区切换；plain：同一页里的筛选（默认） */
export function Tabs(props: TabBarProps & { variant?: "segmented" | "plain"; trailing?: JSX.Element }) {
  return (
    <View class="flex-row items-center gap-2">
      {/* 筛选标签放不下时横向滚动（窗口最窄 360pt），不压到尾部操作上 */}
      <If
        when={props.variant === "segmented"}
        else={<Scroll horizontal scrollbar={false} class="min-w-0 flex-1"><TabBar {...props} look="plain" /></Scroll>}
      >
        <TabBar {...props} look="segmented" />
      </If>
      {props.trailing}
    </View>
  );
}
