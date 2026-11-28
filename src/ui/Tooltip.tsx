// 悬停提示气泡：给 Button / IconButton 的 tooltip 槽用。与其他弹层同一种玻璃，圆角小一档。
import { Text } from "nsh";
import { Tooltip } from "nsh/base";
import { popupEnding, popupStarting, popupTransition } from "./motion";
import { glassClass, glassStyle } from "./material";

export function Tip(props: { text: string }) {
  return (
    <Tooltip
      delay={500}
      class={`rounded-(--radius) px-2 py-1 ${glassClass("popover")} ${popupTransition}`}
      style={glassStyle("popover")}
      startingClass={popupStarting}
      endingClass={popupEnding}
    >
      <Text class="text-xs text-popover-foreground">{props.text}</Text>
    </Tooltip>
  );
}
