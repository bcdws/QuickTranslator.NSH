// 悬停提示气泡：给 Button / IconButton 的 tooltip 槽用。统一弹层外观（popover 底 + 细边 + 主题圆角）。
import { Text } from "nsh";
import { Tooltip } from "nsh/base";
import { popupEnding, popupStarting, popupTransition } from "./motion";

export function Tip(props: { text: string }) {
  return (
    <Tooltip
      delay={500}
      class={`rounded-(--radius-sm) border border-border bg-popover px-2 py-1 ${popupTransition}`}
      startingClass={popupStarting}
      endingClass={popupEnding}
    >
      <Text class="text-xs text-popover-foreground">{props.text}</Text>
    </Tooltip>
  );
}
