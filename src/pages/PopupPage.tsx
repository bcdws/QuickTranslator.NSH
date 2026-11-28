// 划词弹框：自绘标题栏（原文 + 收藏 / 复制 / 固定 / 关闭，可拖动）、原形与查询次数、来源、各源结果；八方向缩放热区。
// 动效：弹框整体上浮 8pt 淡入（slow）；星标收藏时弹一下；复制、固定图标切换（base）；结果到达上浮。
import { computed, createMotion, signal, Scroll, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { DragBar, Icon, IconButton, ResizeEdges, motion } from "../ui";
import { ResultCard, isSlotHidden } from "../components/ResultCard";
import { CopyButton, SessionInfo, StarButton } from "../components/SessionActions";
import { createLookupSession } from "../session";
import type { CaptureContext } from "../context";
import { settings } from "../settings";

export const POPUP_ID = "quick-lookup";

export function PopupPage(props: { text: string; context: CaptureContext | null }) {
  const session = createLookupSession();
  session.run(props.text, props.context);
  const visible = computed(() => session.lookup.slots().filter((s) => !isSlotHidden(s)));
  const enter = createMotion({ enter: motion.riseIn() });
  const pinned = signal(false);
  const pinGlyph = createMotion();

  const close = () => Window.get(POPUP_ID)?.close();
  const togglePin = () => {
    const next = !pinned();
    pinned.set(next);
    Window.get(POPUP_ID)?.set({ closeOnBlur: !next });
    void pinGlyph.play(motion.glyphIn);
  };

  return (
    <View class="flex-1 bg-background" style={enter.style}>
      <DragBar>
        <Text class="flex-1 text-sm font-semibold text-foreground" style={{ numberOfLines: 1 }}>
          {props.text}
        </Text>
        <StarButton session={session} />
        <CopyButton session={session} />
        <IconButton
          testID="pin-button"
          size="sm"
          icon="pin"
          label={pinned() ? "取消固定" : "固定（点击弹框外不关闭）"}
          selected={pinned()}
          onPress={togglePin}
        >
          <View style={pinGlyph.style}>
            <Icon name={pinned() ? "pinFill" : "pin"} size="sm" tone={pinned() ? "primary" : "muted"} />
          </View>
        </IconButton>
        <IconButton size="sm" icon="x" tone="muted" label="关闭（Esc）" onPress={close} />
      </DragBar>

      <View class="gap-1 px-3 pt-2">
        <SessionInfo session={session} />
        <If when={props.context?.context || props.context?.app}>
          <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 2 }}>
            {[props.context?.context, props.context?.app].filter(Boolean).join(" · ")}
          </Text>
        </If>
      </View>

      <Scroll class="flex-1">
        <View class="gap-2 p-3">
          <Each of={visible()} key={(s) => s.id}>
            {(slot) => <ResultCard slot={slot()} scale={settings().popupFontSize} />}
          </Each>
        </View>
      </Scroll>
      <ResizeEdges />
    </View>
  );
}
