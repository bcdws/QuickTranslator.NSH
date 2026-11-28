// 划词弹框（旧版 Views/Definition.xaml）：
// - 标题栏（整行可拖动）按原版排：星标、可编辑原文（18px，默认 2 行、可展开）、音标、发音、原形；
//   右侧是「第 N 次查询 / 收藏？」、复制、固定、关闭；
// - 正文按原版分节：GPT → 释义 → 例句 → 有道翻译 → 百度翻译（额外免费源排在后面），
//   每节只有一条强调色竖条 + 13px 小标题，来源之间不再各占一张玻璃卡；
// - 选中原文的一部分时出现「查询「…」」「收藏「…」」，可返回原文；收藏在后台查出释义后保存并显示进度；
// - 八方向缩放热区。动效：弹框上浮 8pt 淡入；选区操作条上浮 4pt 淡入；星标弹一下；固定图标切换。
import { createMotion, effect, signal, untracked, Scroll, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button, Icon, IconButton, InlineTextArea, ResizeEdges, motion } from "../ui";
import { DefinitionView } from "../components/DefinitionView";
import { CopyButton, PronounceButton, StarButton } from "../components/SessionActions";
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
  /** 原文超过折叠行数时显示展开按钮 */
  const overflow = signal(false);
  const expanded = signal(false);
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
      {/* 标题栏：整行可拖动；原文输入框与按钮仍可点击 */}
      <View desktop={{ windowDrag: true }} class="flex-row items-start gap-1.5 px-2.5 pb-2.5 pt-2.5">
        <StarButton session={session} size="sm" />
        <View class="min-w-0 flex-1 flex-row items-start gap-x-1.5">
          <View class="min-w-0 flex-1">
            <InlineTextArea
              testID="popup-source"
              accessibilityLabel="原文（可修改，Enter 重新查询）"
              value={draft()}
              onChange={(v) => draft.set(v)}
              onSubmit={resubmit}
              onSelectionChange={(start, end) => selection.set({ start, end })}
              minLines={1}
              maxLines={expanded() ? 8 : 2}
              collapsedLines={2}
              onOverflowChange={(o) => {
                overflow.set(o);
                if (!o) expanded.set(false);
              }}
              fontSize={18}
              lineHeight={25}
            />
          </View>
          <If when={overflow() || expanded()}>
            <IconButton
              size="sm"
              icon="chevronDown"
              label={expanded() ? "收起原文" : "展开原文"}
              onPress={() => expanded.set(!expanded())}
            >
              <View style={{ transform: [{ rotate: expanded() ? "180deg" : "0deg" }] }}>
                <Icon name="chevronDown" size="sm" tone="muted" />
              </View>
            </IconButton>
          </If>
          {/* 音标 / 发音 / 原形：与原文第一行对齐 */}
          <View class="flex-row items-center gap-1" style={{ marginTop: 3 }}>
            <If when={session.phonetic()}>
              <Text class="text-sm text-muted-foreground">{`[${session.phonetic()}]`}</Text>
            </If>
            <PronounceButton session={session} size="sm" />
            <If when={session.lemmaLabel()}>
              <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
                原形 {session.lemmaLabel()}
              </Text>
            </If>
          </View>
        </View>
        <View class="flex-row items-center gap-0.5" style={{ marginTop: 1 }}>
          <If
            when={session.suggestStar()}
            else={
              <If when={session.count() > 1}>
                <Text testID="lookup-count" class="text-xs text-muted-foreground">
                  第 {session.count()} 次查询
                </Text>
              </If>
            }
          >
            <Button
              testID="suggest-star"
              size="sm"
              variant="ghost"
              icon="star"
              label="收藏？"
              tooltip="点击收藏，之后会出现在复习中"
              onPress={() => void session.toggleStar()}
            />
          </If>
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
        </View>
      </View>

      {/* 选区操作 / 收藏进度 / 取词上下文 */}
      <If when={inSelection() || (selected() && !inSelection()) || starProgress() || props.context?.context}>
        <View class="gap-1.5 px-2.5 pb-2">
          <If when={inSelection()}>
            <Button size="sm" variant="ghost" icon="arrowLeft" label="返回原文" class="self-start" onPress={backToOriginal} />
          </If>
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
          <If when={!inSelection() && props.context?.context}>
            <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
              {[props.context?.context, props.context?.app].filter(Boolean).join(" · ")}
            </Text>
          </If>
        </View>
      </If>

      <Scroll class="flex-1">
        <View class="px-2.5 pb-2.5">
          <DefinitionView slots={session.lookup.slots()} scale={settings().popupFontSize} />
        </View>
      </Scroll>
      <ResizeEdges />
    </View>
  );
}
