// 划词弹框：标题栏只留操作图标。单词 / 短语：原文以只读文本显示在输入框原来的位置，查询次数与收藏在同一行；
// 长文本 / 段落：不显示原文，只显示译文（收藏挪到标题栏）。正文只有一块：普通源先到先显示，AI 文本流式追加在同一块里。
import { createMotion, effect, signal, Scroll, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { DragBar, Icon, IconButton, ResizeEdges, motion } from "../ui";
import { PrimarySections } from "../components/DefinitionView";
import { CopyButton, PronounceButton, SessionInfo, StarButton } from "../components/SessionActions";
import { createLookupSession } from "../session";
import type { CaptureContext } from "../context";
import { settings } from "../settings";
import { isWordOrPhrase, termTypeOf } from "../lemma";

export const POPUP_ID = "quick-lookup";

export function PopupPage(props: { text: string; context: CaptureContext | null }) {
  const session = createLookupSession({ primaryOnly: true });
  /** 大段句子：正文只显示一块翻译，弹框也更紧凑 */
  const sentence = () => termTypeOf(session.query()) === "sentence";
  /** 长文本 / 段落（不是单词或 5 词以内的短语）：不显示原文，只显示译文 */
  const longText = () => !isWordOrPhrase(session.query());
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
        {/* 长文本 / 段落不显示原文：收藏按钮挪到标题栏 */}
        <If when={longText()}>
          <StarButton session={session} />
        </If>
        <View class="flex-1" />
        <CopyButton session={session} />
        {/* 单词 / 短语的发音在原文后面；长文本没有原文行，发音留在标题栏 */}
        <If when={longText()}>
          <PronounceButton session={session} />
        </If>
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

      {/* 单词 / 短语：收藏 + 原文 + 发音（大一号的图标按钮，紧贴原文），查询次数靠右；
          长文本、段落只显示译文（原文就在用户刚选中的地方） */}
      <If when={!longText()}>
        <View class="gap-1.5 px-3 pt-2">
          {/* 收藏按钮的图标与下方正文左对齐：按钮自带的内边距用负外边距抵掉 */}
          <View class="-ms-2 flex-row items-center gap-0.5">
            <StarButton session={session} size="md" />
            <View selectable class="min-w-0 shrink">
              <Text
                testID="popup-query"
                accessibilityLabel="原文"
                class="text-foreground"
                style={{ fontSize: 18, lineHeight: 25, numberOfLines: sentence() ? 3 : 2 }}
              >
                {session.query()}
              </Text>
            </View>
            <PronounceButton session={session} size="md" />
            <View class="min-w-2 flex-1" />
            <SessionInfo session={session} showLemma={false} />
          </View>
          <If when={!!(props.context?.context || props.context?.app)}>
            <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
              {[props.context?.context, props.context?.app].filter(Boolean).join(" · ")}
            </Text>
          </If>
        </View>
      </If>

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
