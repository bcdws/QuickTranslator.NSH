// 划词弹框：沿用旧版窗体（可拖动标题栏 + 可编辑原文），内容只留两块：
// - 普通翻译：所有普通供应商里最先返回的那个，整块合并展示（不再按供应商各占一张卡）；
// - AI：单独的 AI 回答（未配置 AI 时不显示）。
// 选区查询、收藏、固定、八方向缩放等交互保持不变。
import { createMotion, effect, signal, untracked, Scroll, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button, DragBar, Icon, IconButton, ResizeEdges, Switch, TextArea, motion } from "../ui";
import { PrimarySections } from "../components/DefinitionView";
import { CopyButton, PronounceButton, SessionInfo, StarButton } from "../components/SessionActions";
import { createLookupSession, starInBackground } from "../session";
import type { CaptureContext } from "../context";
import { settings } from "../settings";
import { termTypeOf } from "../lemma";

export const POPUP_ID = "quick-lookup";

type StarProgress = { state: "starring" | "done" | "failed"; text: string } | null;

export function PopupPage(props: { text: string; context: CaptureContext | null }) {
  const session = createLookupSession({ primaryOnly: true });
  const original = props.text;
  const draft = signal(original);
  const selection = signal({ start: 0, end: 0 });
  /** 正在查询原文中选出的一部分（可返回原文） */
  const inSelection = signal(false);
  const starProgress = signal<StarProgress>(null);
  /** 普通翻译里的例句开关 */
  const showExamples = signal(true);
  const aiConfigured = () => !!settings().ai.endpoint;
  /** 大段句子交给模型：只展示 AI 一块；AI 未配置时退回机器翻译 */
  const sentence = () => termTypeOf(draft()) === "sentence";
  const soloAi = () => sentence() && aiConfigured();
  session.run(original, props.context);
  // 弹框关闭（失焦/Esc）后中止进行中的查询：迟到的流式增量不再写回已释放的窗口节点
  effect(() => () => session.cancel());

  const enter = createMotion({ enter: motion.riseIn() });
  const selectionBar = createMotion();
  const pinned = signal(false);
  const pinGlyph = createMotion();

  /** 原文未改动时选中的部分 */
  const selected = () => {
    const { start, end } = selection();
    if (end <= start || draft() !== original) return "";
    const s = original.slice(start, end).trim();
    return s && s !== original.trim() ? s : "";
  };
  let lastSelected = "";
  effect(() => {
    const s = selected();
    if (s && !lastSelected) untracked(() => void selectionBar.play(motion.labelIn));
    lastSelected = s;
  });

  const close = () => Window.get(POPUP_ID)?.close();
  const togglePin = () => {
    const next = !pinned();
    pinned.set(next);
    Window.get(POPUP_ID)?.set({ closeOnBlur: !next });
    void pinGlyph.play(motion.glyphIn);
  };

  /** 整段原文作为上下文 */
  const originalAsContext = (): CaptureContext => ({
    app: props.context?.app ?? "",
    title: props.context?.title ?? "",
    context: original,
  });

  function querySelection() {
    const s = selected();
    if (!s) return;
    inSelection.set(true);
    draft.set(s);
    session.run(s, originalAsContext());
  }

  function backToOriginal() {
    inSelection.set(false);
    draft.set(original);
    session.run(original, props.context);
  }

  function starSelection() {
    const s = selected();
    if (!s) return;
    starProgress.set({ state: "starring", text: s });
    starInBackground(s, originalAsContext())
      .then((word) => starProgress.set({ state: "done", text: word }))
      .catch(() => starProgress.set({ state: "failed", text: s }));
  }

  function resubmit(text: string) {
    const t = text.trim();
    if (!t) return;
    inSelection.set(t !== original.trim());
    session.run(t, t === original.trim() ? props.context : originalAsContext());
  }

  return (
    <View class="flex-1 bg-background" style={enter.style}>
      <DragBar>
        <View class="flex-1">
          <SessionInfo session={session} />
        </View>
        <StarButton session={session} />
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

      <View class="gap-2 px-3 pt-2">
        <If when={inSelection()}>
          <Button size="sm" variant="ghost" icon="arrowLeft" label="返回原文" class="self-start" onPress={backToOriginal} />
        </If>
        <TextArea
          testID="popup-source"
          accessibilityLabel="原文（可修改，Enter 重新查询）"
          value={draft()}
          onChange={(v) => draft.set(v)}
          onSubmit={resubmit}
          onSelectionChange={(start, end) => selection.set({ start, end })}
          minLines={1}
          maxLines={3}
        />
        <If when={selected() && !inSelection()}>
          <View class="flex-row flex-wrap gap-2" style={selectionBar.style}>
            <Button testID="query-selection" size="sm" icon="search" label={`查询「${selected()}」`} onPress={querySelection} />
            <Button testID="star-selection" size="sm" icon="star" label={`收藏「${selected()}」`} onPress={starSelection} />
          </View>
        </If>
        <If when={starProgress()}>
          {(p) => (
            <Text class={`text-xs ${p().state === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
              {p().state === "starring"
                ? `正在收藏「${p().text}」…`
                : p().state === "done"
                  ? `已收藏「${p().text}」`
                  : "收藏失败，请稍后重试"}
            </Text>
          )}
        </If>
        <If when={!inSelection() && (props.context?.context || props.context?.app)}>
          <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
            {[props.context?.context, props.context?.app].filter(Boolean).join(" · ")}
          </Text>
        </If>
      </View>

      <If when={!sentence()}>
        <View class="flex-row items-center gap-2 px-3 pt-1">
          <View class="flex-1" />
          <Switch
            testID="toggle-examples"
            checked={showExamples()}
            onChange={showExamples.set}
            label="例句"
            accessibilityLabel="显示例句"
          />
        </View>
      </If>

      <Scroll class="flex-1">
        <View class="px-3 pb-3 pt-2">
          <If when={soloAi()}>
            <PrimarySections
              mode="ai"
              primary={null}
              ai={session.lookup.slots().find((s) => s.id === "ai") ?? null}
              slots={session.lookup.slots()}
              showExamples={false}
              scale={settings().popupFontSize}
            />
          </If>
          <If when={!soloAi()}>
            <View class="flex-row items-start gap-3">
              <View class="min-w-0 flex-1">
                <PrimarySections
                  mode="translation"
                  primary={session.lookup.primary()}
                  ai={null}
                  slots={session.lookup.slots()}
                  showExamples={showExamples()}
                  scale={settings().popupFontSize}
                />
              </View>
              <If when={aiConfigured()}>
                <View class="min-w-0 flex-1">
                  <PrimarySections
                    mode="ai"
                    primary={null}
                    ai={session.lookup.slots().find((s) => s.id === "ai") ?? null}
                    slots={session.lookup.slots()}
                    showExamples={showExamples()}
                    scale={settings().popupFontSize}
                  />
                </View>
              </If>
            </View>
          </If>
        </View>
      </Scroll>
      <ResizeEdges />
    </View>
  );
}
