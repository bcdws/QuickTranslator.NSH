// 下拉菜单：包裹 nsh/base 的 Menu / MenuItem，统一弹层外观（玻璃）与行几何。
import { Text, type JSX } from "nsh";
import { Menu as BaseMenu, MenuItem as BaseMenuItem } from "nsh/base";
import { Icon } from "./Icon";
import { popupEnding, popupStarting } from "./motion";
import { glassClass, glassStyle } from "./material";
import { POPUP_CLASS, POPUP_ITEM } from "./Controls";

export function Menu(props: {
  trigger: JSX.Element;
  align?: "start" | "end";
  children?: JSX.Element;
}) {
  return (
    <BaseMenu
      trigger={props.trigger}
      align={props.align ?? "start"}
      offset={4}
      popupClass={`min-w-44 ${POPUP_CLASS} ${glassClass("popover")}`}
      popupStyle={glassStyle("popover")}
      popupStartingClass={popupStarting}
      popupEndingClass={popupEnding}
    >
      {props.children}
    </BaseMenu>
  );
}

/** checked 给定时是可勾选项，选中的显示勾选标记 */
export function MenuItem(props: { label: string; checked?: boolean; onSelect: () => void }) {
  return (
    <BaseMenuItem
      checked={props.checked}
      onSelect={props.onSelect}
      class={`${POPUP_ITEM} focus:bg-accent hover:bg-accent`}
      indicatorClass="size-4 items-center justify-center opacity-0 checked:opacity-100"
      indicator={props.checked !== undefined ? <Icon name="check" size="sm" /> : undefined}
    >
      <Text class="text-sm text-popover-foreground">{props.label}</Text>
    </BaseMenuItem>
  );
}
