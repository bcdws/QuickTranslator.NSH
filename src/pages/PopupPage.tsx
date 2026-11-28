// 划词弹框：自绘标题栏（拖动 + 关闭）、原文与来源、各翻译源结果卡；八方向缩放热区。
// 动效：弹框整体从下方 8pt 上浮淡入（slow, ease-out）；结果卡到达上浮（ResultCard）。
import { computed, createMotion, Scroll, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { DragBar, IconButton, ResizeEdges, motion } from "../ui";
import { createLookup } from "../lookup";
import { ResultCard, isSlotHidden } from "../components/ResultCard";
import type { CaptureContext } from "../context";

export const POPUP_ID = "quick-lookup";

export function PopupPage(props: { text: string; context: CaptureContext | null }) {
  const lookup = createLookup();
  lookup.run(props.text, props.context);
  const visible = computed(() => lookup.slots().filter((s) => !isSlotHidden(s)));
  const enter = createMotion({ enter: motion.riseIn() });
  const close = () => Window.get(POPUP_ID)?.close();

  return (
    <View class="flex-1 bg-background" style={enter.style}>
      <DragBar>
        <Text class="flex-1 text-sm font-semibold text-foreground" style={{ numberOfLines: 1 }}>
          {props.text}
        </Text>
        <IconButton size="sm" icon="x" tone="muted" label="关闭（Esc）" onPress={close} />
      </DragBar>
      <If when={props.context?.app || props.context?.context}>
        <Text class="px-3 pt-2 text-xs text-muted-foreground" style={{ numberOfLines: 2 }}>
          {[props.context?.context, props.context?.app].filter(Boolean).join(" · ")}
        </Text>
      </If>
      <Scroll class="flex-1">
        <View class="gap-2 p-3">
          <Each of={visible()} key={(s) => s.id}>
            {(slot) => <ResultCard slot={slot()} />}
          </Each>
        </View>
      </Scroll>
      <ResizeEdges />
    </View>
  );
}
