// 选择类控件：Switch、Select、Segmented（单选分段，ToggleGroup）、Tabs（下划线滑动指示）。
// 每个都包裹 nsh/base 的同名元素，样式与状态在这里。
import { Text, View, type JSX } from "nsh";
import {
  Select as BaseSelect,
  Slider as BaseSlider,
  Switch as BaseSwitch,
  Tab,
  Tabs as BaseTabs,
  Toggle,
  ToggleGroup,
} from "nsh/base";
import { Icon } from "./Icon";
import { hoverTransition, popupEnding, popupStarting, popupTransition, pressScale } from "./motion";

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
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      onChange={(e) => props.onChange(e.checked)}
      class="flex-row items-center gap-2 disabled:opacity-50"
      trackClass="h-5 w-9 rounded-full bg-input p-0.5 transition-colors duration-180 ease-out checked:bg-primary focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
      thumbClass="size-4 rounded-full bg-background transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] checked:translate-x-4 motion-reduce:transition-none"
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
      class={`h-5 justify-center ${props.class ?? ""}`}
      trackClass="h-5 justify-center"
      indicatorClass="h-1.5 rounded-full bg-input"
      rangeClass="rounded-full bg-primary"
      thumbClass="size-4 rounded-full border border-input bg-background focus-visible:ring-2 focus-visible:ring-ring active:scale-110 transition-transform duration-120 motion-reduce:transition-none"
    />
  );
}

// ---------- Select ----------

export interface SelectOption {
  value: string;
  label: string;
}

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
      class={`h-8 flex-row items-center justify-between gap-2 rounded-(--radius) border border-input bg-card px-2.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring ${hoverTransition} ${props.class ?? ""}`}
      trigger={
        <View class="flex-1 flex-row items-center justify-between gap-2">
          <Text class="text-sm text-foreground" style={{ numberOfLines: 1 }}>
            {current()}
          </Text>
          <Icon name="chevronDown" size="sm" tone="muted" />
        </View>
      }
      cover={false}
      popupClass={`rounded-(--radius) border border-border bg-popover p-1 ${popupTransition}`}
      popupStartingClass={popupStarting}
      popupEndingClass={popupEnding}
      itemClass="h-7 flex-row items-center rounded-(--radius-sm) px-2 text-sm text-popover-foreground focus:bg-accent selected:font-semibold"
    />
  );
}

// ---------- Segmented（单选分段） ----------

export function Segmented(props: {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  size?: "sm" | "md";
  testID?: string;
}) {
  return (
    <ToggleGroup
      testID={props.testID}
      class="flex-row self-start rounded-(--radius) bg-muted p-0.5"
    >
      <Each of={props.options} key={(o) => o.value}>
        {(o) => (
          <Toggle
            pressed={props.value === o().value}
            onChange={() => props.onChange(o().value)}
            accessibilityLabel={o().label}
            class={`${props.size === "sm" ? "h-6 px-2" : "h-7 px-3"} items-center justify-center rounded-(--radius-sm) hover:bg-accent/60 aria-pressed:bg-card focus-visible:ring-2 focus-visible:ring-ring ${hoverTransition} ${pressScale}`}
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
          </Toggle>
        )}
      </Each>
    </ToggleGroup>
  );
}

// ---------- SideTabs（左侧导航：竖排标签 + 滑动选中底） ----------

export function SideTabs(props: {
  options: (TabOption & { icon?: import("./Icon").IconName })[];
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
}) {
  return (
    <BaseTabs
      orientation="vertical"
      accessibilityLabel={props.accessibilityLabel}
      class="gap-0.5"
      indicatorClass="inset-x-0 rounded-(--radius) bg-accent transition-all duration-240 ease-in-out motion-reduce:transition-none"
    >
      <Each of={props.options} key={(o) => o.value}>
        {(o) => (
          <Tab
            testID={`nav-${o().value}`}
            selected={props.value === o().value}
            onPress={() => props.onChange(o().value)}
            class={`h-8 flex-row items-center gap-2 rounded-(--radius) px-2.5 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring ${hoverTransition}`}
          >
            {o().icon ? <Icon name={o().icon!} size="sm" tone={props.value === o().value ? "default" : "muted"} /> : null}
            <Text
              class="text-sm"
              classList={{
                "font-medium text-foreground": props.value === o().value,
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

// ---------- Tabs（文字标签 + 滑动下划线） ----------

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
  trailing?: JSX.Element;
}) {
  return (
    <View class="flex-row items-center gap-2 border-b border-border">
      <BaseTabs
        orientation="horizontal"
        accessibilityLabel={props.accessibilityLabel}
        class="flex-1 flex-row gap-1"
        indicatorClass="bottom-0 h-0.5 rounded-full bg-primary transition-all duration-240 ease-in-out motion-reduce:transition-none"
      >
        <Each of={props.options} key={(o) => o.value}>
          {(o) => (
            <Tab
              selected={props.value === o().value}
              onPress={() => props.onChange(o().value)}
              class={`h-8 flex-row items-center gap-1 rounded-t-(--radius-sm) px-2 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring ${hoverTransition}`}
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
                <Text class="text-xs text-muted-foreground">{o().count}</Text>
              </If>
            </Tab>
          )}
        </Each>
      </BaseTabs>
      {props.trailing}
    </View>
  );
}
