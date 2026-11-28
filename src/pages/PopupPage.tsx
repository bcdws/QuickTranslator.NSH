// 划词弹框（旧版 Views/Definition.xaml）：
// - 标题栏（可拖动）：原形 / 第 N 次查询、收藏、复制、固定、关闭；
// - 原文可编辑：改完按 Enter 重新查询；选中原文的一部分时出现「查询「…」」「收藏「…」」：
//   查询时整段原文作为上下文，可「返回原文」；收藏在后台查出释义后连同上下文保存，下方显示进度；
// - 来源、各翻译源结果；八方向缩放热区。
// 动效：弹框上浮 8pt 淡入（slow）；选区操作条上浮 4pt 淡入（labelIn）；星标弹一下；复制、固定图标切换（base）。
import { computed, createMotion, effect, signal, untracked, Scroll, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button, DragBar, Icon, IconButton, ResizeEdges, TextArea, motion } from "../ui";
import { ResultCard, isSlotHidden } from "../components/ResultCard";
import { CopyButton, SessionInfo, StarButton } from "../components/SessionActions";
import { createLookupSession, starInBackground } from "../session";
import type { CaptureContext } from "../context";
import { settings } from "../settings";

export const POPUP_ID = "quick-lookup";

type StarProgress = { state: "starring" | "done" | "failed"; text: string } | null;

export function PopupPage(props: { text: string; context: CaptureContext | null }) {
  const session = createLookupSession();
  const original = props.text;
  const draft = signal(original);
  const selection = signal({ start: 0, end: 0 });
  /** 正在查询原文中选出的一部分（可返回原文） */
  const inSelection = signal(false);
  const starProgress = signal<StarProgress>(null);
  session.run(original, props.context);

  const visible = computed(() => session.lookup.slots().filter((s) => !isSlotHidden(s)));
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
