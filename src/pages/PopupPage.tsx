// 划词弹框：像一页纸——暖白纸色、墨色正文、衬线词头，没有卡片和多余的框。
// 单词 / 短语：词头（收藏 + 原文 + 发音）、音标 + 标音（中文词语为拼音）、所在句子；长文本 / 段落：不显示原文，只显示译文（收藏、发音挪到标题栏）。
//
// 尺寸：窗口跟随内容（sizeToContent），在 [最小, 最大] 之间尽量包住内容、不留空白；
// 内容只比最大高度多出 SLACK 以内时直接把弹框放高这么一点，不出纵向滚动条；更长才滚动。
// 用户拖边缩放后，本次弹框改为用户给的大小（正文铺满、可滚动）；下次唤起仍按上面的规则。
import { createMotion, effect, signal, Scroll, Text, View } from "nsh";
import { currentWindow, Window } from "nsh/desktop";
import type { Bounds } from "nsh/types";
import { DragBar, Icon, IconButton, PaperGrid, ResizeEdges, motion } from "../ui";
import { READING_SERIF } from "../ui/fonts";
import { PrimarySections, aiTextOf } from "../components/DefinitionView";
import { parseAiSenses } from "../senses";
import { CopyButton, PronounceButton, SessionInfo, StarButton } from "../components/SessionActions";
import { createLookupSession } from "../session";
import type { CaptureContext } from "../context";
import { settings, type PopupWidth } from "../settings";
import { isWordOrPhrase, termTypeOf } from "../lemma";
import { placePopup } from "../popupPlacement";
import { log, stackHere, textInfo } from "../log";

export const POPUP_ID = "quick-lookup";

/** 用户拖动缩放的下限 */
export const POPUP_MIN_SIZE = { width: 260, height: 120 };
/** 打开时的大小：内容排好前只用来定位，随即按内容收放 */
export const POPUP_OPEN_SIZE = { width: 280, height: 140 };
/** 跟随内容时的宽度范围：下限固定，上限是设置里的「最大宽度」档位 */
const MIN_WIDTH = 260;
// 单词 / 短语（5 词以内）的释义行短，窄一些；长文本、段落宽一些，同样的译文排出来行数少、弹框不会太高
const MAX_WIDTH: Record<"word" | "text", Record<PopupWidth, number>> = {
  word: { narrow: 340, normal: 400, wide: 480 },
  text: { narrow: 500, normal: 600, wide: 700 },
};
/** 跟随内容时的最大高度：单词弹框信息多一些，长文本译文读一屏即可 */
const MAX_HEIGHT = { word: 460, text: 380 };
/** 内容只超出最大高度这么多时，放高弹框而不是出滚动条 */
const SLACK = 10;

type Size = { width: number; height: number };
const near = (a: number, b: number) => Math.abs(a - b) < 1.5;
const sameSize = (a: Size, b: Size) => near(a.width, b.width) && near(a.height, b.height);

export function PopupPage(props: { text: string; context: CaptureContext | null }) {
  const session = createLookupSession({ primaryOnly: true });
  /** 大段句子：正文只显示一块翻译 */
  const sentence = () => termTypeOf(session.query()) === "sentence";
  /** 长文本 / 段落（不是单词或 5 词以内的短语）：不显示原文，只显示译文 */
  const longText = () => !isWordOrPhrase(session.query());
  const mountedAt = Date.now();
  // 用传进来的文字判断（session.query() 要等 run 之后才有）
  const mode = termTypeOf(props.text) === "word" ? "word" : isWordOrPhrase(props.text) ? "phrase" : "long";
  log("popup", "mount", { text: textInfo(props.text), mode });
  session.run(props.text, props.context);
  // 弹框关闭（失焦/Esc）后中止进行中的查询：迟到的流式增量不再写回已释放的窗口节点
  effect(() => () => {
    log("popup", "dispose", { aliveMs: Date.now() - mountedAt, stack: stackHere() });
    session.cancel();
  });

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
  const aiParsed = () => parseAiSenses(aiTextOf(aiSlot()));
  /** 词头下一行：英文单词的音标，中文词语的拼音 */
  const headPhonetic = () => session.phonetic() || aiParsed().pinyin;
  const headSound = () => aiParsed().sound;

  // ---------- 尺寸：跟随内容 ----------
  const win = currentWindow();
  /** true：窗口跟随内容；用户拖边缩放后本次改为 false */
  const fitted = signal(true);
  // 标题栏 + 词头的高度（正文可用高度 = 最大高度 − 它们）
  const barHeight = signal(0);
  const headHeight = signal(0);
  const headerHeight = () => barHeight() + headHeight();
  const contentHeight = signal(0);
  const scrollMax = () => Math.max(80, (longText() ? MAX_HEIGHT.text : MAX_HEIGHT.word) - headerHeight());
  const scrollStyle = () => {
    if (!fitted()) return {};
    const max = scrollMax();
    return { maxHeight: contentHeight() <= max + SLACK ? max + SLACK : max };
  };
  effect(() => {
    if (!fitted()) win.set({ sizeToContent: false });
  });

  // 内容一变，窗口大小就变：按新大小重新放到鼠标旁边（与打开时同一规则）。
  // 用户拖动标题栏移过之后就不再挪它。
  let userMoved = false;
  let expected: { x: number; y: number } | null = null;
  let lastSize: Size | null = null;
  const placeFor = (size: Size) => {
    const c = props.context;
    if (c?.x !== undefined && c?.y !== undefined) return placePopup(c.x, c.y, size.width, size.height);
    const vb = win.state()?.display?.visibleBounds;
    if (!vb) return null;
    return {
      x: vb.origin.x + Math.max(0, (vb.size.width - size.width) / 2),
      y: vb.origin.y + Math.max(0, (vb.size.height - size.height) / 2),
    };
  };
  const follow = (bounds: Bounds) => {
    const p = placeFor(bounds.size);
    if (!p || (near(p.x, bounds.origin.x) && near(p.y, bounds.origin.y))) return;
    expected = p;
    win.setBounds({ origin: p });
  };

  // 拖边缩放：指针进入缩放热区时先暂停跟随（否则内容尺寸会把窗口拉回去）；
  // 离开时尺寸变了就是用户缩放过，本次不再跟随，没变就恢复跟随。
  let frozen: Size | null = null;
  const onEdgeEnter = () => {
    if (!fitted() || frozen) return;
    frozen = win.state()?.bounds.size ?? lastSize;
    win.set({ sizeToContent: false });
  };
  const onEdgeLeave = () => {
    if (!frozen) return;
    const now = win.state()?.bounds.size;
    const resized = !!now && !sameSize(now, frozen);
    frozen = null;
    if (resized) fitted.set(false);
    else win.set({ sizeToContent: true });
  };

  // 焦点与关闭：「点击外面关闭」靠失焦，查询被提前取消也多半和这里有关
  win.on("focusChange", ({ focused }) => log("popup", "focus", { focused, aliveMs: Date.now() - mountedAt }));
  win.on("close", () => log("popup", "close", { aliveMs: Date.now() - mountedAt, pinned: pinned() }));

  win.on("boundsChange", ({ bounds }) => {
    const sizeChanged = !lastSize || !sameSize(lastSize, bounds.size);
    lastSize = bounds.size;
    if (frozen) {
      if (!sameSize(bounds.size, frozen)) {
        frozen = null;
        fitted.set(false);
      }
      return;
    }
    if (sizeChanged) {
      if (fitted() && !userMoved) follow(bounds);
      return;
    }
    // 只有位置变了：是自己挪的就忽略，否则是用户拖动了标题栏
    if (expected && near(expected.x, bounds.origin.x) && near(expected.y, bounds.origin.y)) {
      expected = null;
      return;
    }
    userMoved = true;
  });

  return (
    <View
      class={`${fitted() ? "" : "flex-1 "}overflow-hidden rounded-[14px] border border-input bg-paper`}
      style={fitted() ? { ...enter.style, minWidth: MIN_WIDTH, maxWidth: MAX_WIDTH[longText() ? "text" : "word"][settings().popupWidth] } : enter.style}
    >
      {/* 标题栏：纯纸色，不铺格子，下面一条细线和正文分开 */}
      <View class="border-b border-border" onLayout={(e) => barHeight.set(e.bounds.size.height)}>
        <DragBar>
          {/* 长文本 / 段落不显示原文：收藏按钮挪到标题栏 */}
          <If when={longText()}>
            <StarButton session={session} />
          </If>
          <View class="flex-1" />
          <CopyButton session={session} />
          {/* 单词 / 短语的发音在词头后面；长文本没有词头，发音留在标题栏 */}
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
      </View>

      {/* 正文区（词头 + 释义）：铺格子纸纹理 */}
      <View class={fitted() ? "overflow-hidden" : "flex-1 overflow-hidden"}>
        <PaperGrid />
        {/* 词头：收藏 + 原文（衬线大字）+ 发音，查询次数靠右；下面一行所在句子 */}
        <View onLayout={(e) => headHeight.set(e.bounds.size.height)}>
        <If when={!longText()}>
          <View class="px-4 pb-1 pt-2">
            {/* 收藏按钮的图标与下方正文左对齐：按钮自带的内边距用负外边距抵掉 */}
            <View class="-ms-2 flex-row items-center gap-0.5">
              <StarButton session={session} size="md" />
              <View selectable class="min-w-0 shrink">
                <Text
                  testID="popup-query"
                  accessibilityLabel="原文"
                  class="text-ink"
                  style={{ fontFamily: READING_SERIF, fontSize: 22, lineHeight: 30, numberOfLines: sentence() ? 3 : 2 }}
                >
                  {session.query()}
                </Text>
              </View>
              <PronounceButton session={session} size="md" />
              <View class="min-w-3 flex-1" />
              <SessionInfo session={session} showLemma={false} />
            </View>
            {/* 音标（有道词典）右边是 AI 给的标音；中文词语没有音标，显示 AI 给的拼音 */}
            <If when={!!headPhonetic() || !!headSound()}>
              <View class="flex-row flex-wrap items-baseline gap-x-2.5" selectable>
                {/* 变形词借用原形的音标：前面写上原形（environment ɪnˈvaɪrənmənt） */}
                <If when={!!headPhonetic() && !!session.phoneticOf()}>
                  <Text class="text-ink-muted" style={{ fontSize: 12, lineHeight: 18 }}>
                    {session.phoneticOf()}
                  </Text>
                </If>
                <If when={!!headPhonetic()}>
                  <Text class="text-ink-muted" style={{ fontFamily: READING_SERIF, fontSize: 13, lineHeight: 18 }}>
                    {headPhonetic()}
                  </Text>
                </If>
                <If when={!!headSound()}>
                  <Text
                    testID="popup-sound"
                    accessibilityLabel={`标音 ${headSound()}`}
                    class="text-ink-muted"
                    style={{ fontSize: 13, lineHeight: 18 }}
                  >
                    {headSound()}
                  </Text>
                </If>
              </View>
            </If>
            <If when={!!props.context?.context}>
              <Text class="mt-1 text-xs text-ink-muted" style={{ numberOfLines: 1 }}>
                {props.context?.context}
              </Text>
            </If>
          </View>
        </If>
        </View>

        <Scroll class={fitted() ? "" : "flex-1"} style={scrollStyle()}>
          <View class="px-4 pb-4 pt-3" onLayout={(e) => contentHeight.set(e.bounds.size.height)}>
            <PrimarySections
              mode={sentence() ? "sentence" : "translation"}
              primary={session.lookup.primary()}
              ai={aiSlot()}
              slots={session.lookup.slots()}
              scale={settings().popupFontSize}
            />
          </View>
        </Scroll>
      </View>
      <ResizeEdges onEdgeEnter={onEdgeEnter} onEdgeLeave={onEdgeLeave} />
    </View>
  );
}
