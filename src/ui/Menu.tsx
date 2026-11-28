// 下拉菜单：包裹 nsh/base 的 Menu / MenuItem / MenuSeparator，统一弹层外观与行几何。
import { Text, View, type JSX } from "nsh";
import { Menu as BaseMenu, MenuItem as BaseMenuItem, MenuSeparator as BaseSeparator } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { popupEnding, popupStarting, popupTransition } from "./motion";

export function Menu(props: {
  trigger: JSX.Element;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: "start" | "end";
  children?: JSX.Element;
}) {
  return (
    <BaseMenu
      trigger={props.trigger}
      open={props.open}
      onOpenChange={(e) => props.onOpenChange?.(e.open)}
      align={props.align ?? "start"}
      offset={4}
      popupClass={`min-w-40 rounded-(--radius) border border-border bg-popover p-1 ${popupTransition}`}
      popupStartingClass={popupStarting}
      popupEndingClass={popupEnding}
    >
      {props.children}
    </BaseMenu>
  );
}

export function MenuItem(props: {
  label: string;
  icon?: IconName;
  /** 可勾选项：显示勾选标记 */
  checked?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}) {
  return (
    <BaseMenuItem
      checked={props.checked}
      disabled={props.disabled}
      onSelect={props.onSelect}
      class="h-7 flex-row items-center gap-2 rounded-(--radius-sm) px-2 focus:bg-accent hover:bg-accent disabled:opacity-50"
      indicatorClass="size-4 items-center justify-center opacity-0 checked:opacity-100"
      indicator={props.checked !== undefined ? <Icon name="check" size="sm" /> : undefined}
    >
      <View class="flex-row items-center gap-2">
        {props.icon ? <Icon name={props.icon} size="sm" tone={props.destructive ? "destructive" : "default"} /> : null}
        <Text class={`text-sm ${props.destructive ? "text-destructive" : "text-popover-foreground"}`}>{props.label}</Text>
      </View>
    </BaseMenuItem>
  );
}

export function MenuSeparator() {
  return <BaseSeparator class="my-1 h-px bg-border" />;
}
