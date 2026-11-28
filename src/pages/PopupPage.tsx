// 划词弹框：标题栏只留操作图标；原文以只读文本显示在输入框原来的位置，
// 查询次数与收藏也在同一行。正文只有一块：普通源先到先显示，AI 文本流式追加在同一块里。
import { createMotion, effect, signal, Scroll, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { DragBar, Icon, IconButton, ResizeEdges, motion } from "../ui";
import { PrimarySections } from "../components/DefinitionView";
import { CopyButton, PronounceButton, SessionInfo, StarButton } from "../components/SessionActions";
import { createLookupSession } from "../session";
import type { CaptureContext } from "../context";
import { settings } from "../settings";
import { termTypeOf } from "../lemma";

export const POPUP_ID = "quick-lookup";

export function PopupPage(props: { text: string; context: CaptureContext | null }) {
  const session = createLookupSession({ primaryOnly: true });
  /** 大段句子：正文只显示一块翻译，弹框也更紧凑 */
  const sentence = () => termTypeOf(session.query()) === "sentence";
  session.run(props.text, props.context);
  // 弹框关闭（失焦/Esc）后中止进行中的查询：迟到的流式增量不再写回已释放的窗口节点
  effect(() => () => session.cancel());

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

  const aiSlot = () => session.lookup.slots().find((s) => s.id === "ai") ?? null;

  return (
    <View class="flex-1 bg-background" style={enter.style}>
      <DragBar>
        <View class="flex-1" />
        <CopyButton session={session} />
        <PronounceButton session={session} />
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

      <View class="gap-1.5 px-3 pt-2">
        <View class="flex-row items-start gap-2">
          <View selectable class="min-w-0 flex-1">
            <Text
              testID="popup-query"
              accessibilityLabel="原文"
              class="text-foreground"
              style={{ fontSize: 18, lineHeight: 25, numberOfLines: sentence() ? 3 : 2 }}
            >
              {session.query()}
            </Text>
          </View>
          <View class="flex-row items-center gap-1">
            <SessionInfo session={session} showLemma={false} />
            <StarButton session={session} />
          </View>
        </View>
        <If when={!!(props.context?.context || props.context?.app)}>
          <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
            {[props.context?.context, props.context?.app].filter(Boolean).join(" · ")}
          </Text>
        </If>
      </View>

      <Scroll class="flex-1">
        <View class="px-3 pb-3 pt-2">
          <PrimarySections
            mode={sentence() ? "sentence" : "translation"}
            primary={session.lookup.primary()}
            ai={aiSlot()}
            slots={session.lookup.slots()}
            scale={settings().popupFontSize}
          />
        </View>
      </Scroll>
      <ResizeEdges />
    </View>
  );
}
