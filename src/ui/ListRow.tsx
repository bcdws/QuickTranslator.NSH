// 列表行：可按、可聚焦（Enter / Space 等同点击）、悬停底色、选中底色、右键菜单。
// 行本身不保存状态（List 会复用行给别的数据）：选中与否由页面按 id 传入。
import { View, type JSX, type PressEvent, type ContextMenuEvent, type ViewRef } from "nsh";
import { hoverTransition } from "./motion";

export function ListRow(props: {
  selected?: boolean;
  accessibilityLabel: string;
  testID?: string;
  onPress?: (e: PressEvent) => void;
  onContextMenu?: (e: ContextMenuEvent) => void;
  children?: JSX.Element;
}) {
  let ref: ViewRef | undefined;
  return (
    <View
      ref={ref}
      testID={props.testID}
      role="button"
      focusable
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: !!props.selected }}
      onPress={(e) => {
        ref?.focus();
        props.onPress?.(e);
      }}
      onContextMenu={props.onContextMenu}
      class={`min-h-11 flex-row items-center gap-3 rounded-(--radius-lg) px-3 py-1.5 hover:bg-accent active:bg-fill focus-visible:ring-2 focus-visible:ring-ring ${hoverTransition}`}
      classList={{ "bg-card shadow-sm": !!props.selected }}
    >
      {props.children}
    </View>
  );
}
