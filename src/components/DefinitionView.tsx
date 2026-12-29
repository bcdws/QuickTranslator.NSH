// 弹框正文：按纸质词典排版。
// - 小节标题是浅墨色小字 + 一条细线（「译文」「例句」），不画卡片、竖条或底色
// - 「本句：…」（模型给出的当前语境含义）与「谐音」（模型给出的标音）放最前，这两项只由模型给
// - 词性用衬线斜体缩写（n. v. adj.），释义悬挂在词性右边；英文例句用衬线体，中文译文用浅墨色
// - 正文字号跟随「弹框字号」档位，行距 1.7，读起来松一些
// 普通源（随机选中的那一个）先到先显示，模型文本流式到达后并进同一块；
// 音标、例句、词性义项来自有道词典，与选中哪个普通源无关。
import { effect, signal, Text, View, type JSX } from "nsh";
import { Icon, WordWrapText } from "../ui";
import { READING_SERIF } from "../ui/fonts";
import { dictExamples, dictSenses, type Slot } from "../lookup";
import type { DictInfo } from "../providers";
import { errorText, type TextScale } from "./ResultCard";
import { mergeSenses, parseAiSenses, posKey } from "../senses";
import { ServiceHelp } from "./ServiceHelp";
import { POPUP_FONT, popupLineHeight as lineOf } from "../ui/popupStyle";

/** 小节：浅墨色小标题 + 细线（加载中时标题后面跳动的省略号） */
function Section(props: { title: string; loading?: boolean; testID?: string; children?: JSX.Element | JSX.Element[] }) {
  return (
    <View testID={props.testID} class="pb-1">
      <View class="mb-2 flex-row items-center gap-2">
        <Text class="font-medium text-ink-muted" style={{ fontSize: 12, lineHeight: 16, letterSpacing: 1 }}>
          {props.title}
        </Text>
        <If when={props.loading}>
          <View class="animate-pulse motion-reduce:animate-none">
            <Icon name="ellipsis" size="sm" tone="muted" />
          </View>
        </If>
        <View class="h-px flex-1 bg-rule" />
      </View>
      {props.children}
    </View>
  );
}

function hiddenError(slot?: Slot | null): boolean {
  return slot?.status === "error" && /not-configured/.test(slot.error ?? "");
}

function valueLines(slot?: Slot): { pos?: string; text: string }[] {
  return slot?.status === "ok" ? (slot.value?.lines ?? []) : [];
}

/** AI 源当前要解析的文本：流式中用已到达的部分，完成后用全文 */
export function aiTextOf(slot: Slot | null): string {
  if (!slot || hiddenError(slot)) return "";
  if (slot.status === "loading") return slot.partial ?? "";
  return slot.status === "ok" ? textOf(slot) : "";
}

function textOf(slot?: Slot): string {
  return valueLines(slot)
    .map((l) => (l.pos ? `${l.pos} ${l.text}` : l.text))
    .join("\n");
}

/** 词性缩写：n. v. adj.；认不出的原样 */
function posAbbr(label: string): string {
  const key = posKey(label);
  return /^[a-z]+$/.test(key) ? `${key}.` : label.trim();
}

export type ResultMode = "translation" | "sentence";

/**
 * 还没有结果时的状态文字：查询中（还没连上）→ 等待中（服务已响应、在等模型）→ 思考中；
 * 超过 3 秒带上已等的秒数。不出现「AI」字样。
 */
export function waitingLabel(ai: Slot | null | undefined, now: number): string {
  const label = ai?.status === "loading" ? (ai.thinking ? "思考中…" : ai.connected ? "等待中…" : "查询中…") : "查询中…";
  const secs = ai?.startedAt ? Math.floor((now - ai.startedAt) / 1000) : 0;
  return secs >= 3 ? `${label} ${secs} 秒` : label;
}

/**
 * 弹框结果：普通源与 AI 合并成同一块。
 * props 是响应式 getter，组件体只执行一次，所以全部用函数在 JSX 里现取。
 */
export function PrimarySections(props: {
  query: string;
  retry: () => void;
  mode: ResultMode;
  primary: Slot | null;
  ai: Slot | null;
  slots: Slot[];
  /** 有道词典的音标、例句、词性义项：与选中哪个普通源无关 */
  dictionary?: DictInfo | null;
  scale?: TextScale;
}) {
  const px = () => POPUP_FONT[props.scale ?? "md"];
  const body = () => ({ fontSize: px(), lineHeight: lineOf(px()) });
  const usable = (s: Slot | null) => (s && !hiddenError(s) ? s : null);
  const primary = () => usable(props.primary);
  const ai = () => usable(props.ai);
  const aiText = () => aiTextOf(ai());
  const aiParsed = () => parseAiSenses(aiText());
  /** 词典（有道）按词性给的义项：和音标、例句一起很快就到，先显示 */
  const dictGroups = () => dictSenses(props.dictionary ?? null);
  /** 词典义项在前，模型的义项按词性并进同一组（同词性、去重近义；每组词典 4 + 模型 3，最多 7） */
  const groups = () =>
    dictGroups().length
      ? mergeSenses(dictGroups(), aiParsed().groups, { maxPerGroup: 7, maxExtraPerGroup: 3 })
      : aiParsed().groups;
  const entries = () => aiParsed().entries;
  /**
   * 普通源（有道 / 百度）的机翻：AI 已按词性给出义项时不再单独显示（单独一行「货币」很突兀）；
   * AI 还没出义项、没配置或失败时照常显示，弹框不至于空着。
   */
  const machineText = () =>
    !groups().length && !entries().length && primary() && primary()!.status === "ok"
      ? textOf(primary() ?? undefined)
      : "";
  const ordinary = () => props.slots.filter((s) => s.id !== "ai");
  // 等待中的状态与已等秒数（每秒刷新）：网关排队时可能要等几十秒，要让人看出没卡死
  const now = signal(Date.now());
  const ticker = setInterval(() => now.set(Date.now()), 1000);
  effect(() => () => clearInterval(ticker));
  const waitingText = () => waitingLabel(props.ai, now());
  const examples = () => dictExamples(props.dictionary ?? null);
  /** 句子：模型译文优先，模型没配 / 失败时退回机翻（这次随机选中的那个普通源） */
  const machine = () => ordinary().find((s) => s.status === "ok" && !hiddenError(s)) ?? null;
  const sentenceText = () => aiText() || textOf(machine() ?? undefined);
  const busy = () =>
    props.mode === "sentence"
      ? (ai()?.status === "loading" && !aiText()) ||
        (!aiText() && ordinary().some((s) => s.status === "loading"))
      : primary()?.status === "loading" || (ai()?.status === "loading" && !aiText());
  const settled = () => props.slots.length > 0 && props.slots.every((s) => s.status !== "loading");
  const notes = () => aiParsed().notes;
  const hasBody = () =>
    props.mode === "sentence"
      ? !!sentenceText()
      : !!(groups().length || entries().length || notes().length || machineText() || aiText());

  return (
    <View>
      <Section title="译文" testID={props.mode === "sentence" ? "section-sentence" : "section-primary"} loading={busy()}>
        <If when={props.mode === "translation"}>
          <View class="gap-1.5">
            {/* AI 的「本句：…」放最前（与原版一致）：它是这个词在当前语境里的意思 */}
            <Each of={notes()}>
              {(n) => (
                <If
                  when={n().startsWith("本句：")}
                  else={<WordWrapText text={n()} class="text-ink" style={body()} />}
                >
                  <View class="flex-row items-baseline gap-2">
                    <Text class="font-medium text-ink-muted" style={{ fontSize: px() - 2, lineHeight: lineOf(px()) }}>
                      本句
                    </Text>
                    <View class="min-w-0 shrink">
                      <WordWrapText text={n().slice(3)} class="text-ink" style={body()} />
                    </View>
                  </View>
                </If>
              )}
            </Each>

            {/* 义项：词性缩写（衬线斜体）在左，释义悬挂在右 */}
            <Each of={groups()} key={(g) => g.pos}>
              {(g) => (
                <View class="flex-row items-baseline gap-2">
                  <If when={!!g().pos}>
                    <Text
                      class="text-ink-muted"
                      style={{ fontFamily: READING_SERIF, fontStyle: "italic", fontSize: px(), lineHeight: lineOf(px()), minWidth: 24 }}
                    >
                      {posAbbr(g().pos)}
                    </Text>
                  </If>
                  <View class="min-w-0 shrink">
                    <WordWrapText text={g().senses.join("；")} class="text-ink" style={body()} />
                  </View>
                </View>
              )}
            </Each>

            {/* 中文词语的英文译法：词性 + 英文（衬线）+ 音标 + 标音 */}
            <Each of={entries()} key={(e) => `${e.pos}|${e.word}`}>
              {(e) => (
                <View class="flex-row items-baseline gap-2">
                  <Text
                    class="text-ink-muted"
                    style={{ fontFamily: READING_SERIF, fontStyle: "italic", fontSize: px(), lineHeight: lineOf(px()), minWidth: 24 }}
                  >
                    {posAbbr(e().pos)}
                  </Text>
                  <View class="min-w-0 shrink flex-row flex-wrap items-baseline gap-x-2" selectable>
                    <Text class="text-ink" style={{ fontFamily: READING_SERIF, fontSize: px() + 1, lineHeight: lineOf(px()) }}>
                      {e().word}
                    </Text>
                    <If when={!!e().ipa}>
                      <Text class="text-ink-muted" style={{ fontFamily: READING_SERIF, fontSize: px() - 1, lineHeight: lineOf(px()) }}>
                        {e().ipa}
                      </Text>
                    </If>
                    <If when={!!e().sound}>
                      <Text
                        accessibilityLabel={`标音 ${e().sound}`}
                        class="text-ink-muted"
                        style={{ fontSize: px() - 1, lineHeight: lineOf(px()) }}
                      >
                        {e().sound}
                      </Text>
                    </If>
                  </View>
                </View>
              )}
            </Each>

            <If when={!!machineText()}>
              <WordWrapText text={machineText()} class="text-ink" style={body()} />
            </If>

            {/* 机翻先到了，模型的义项、谐音还在路上：说一声，免得以为查完了就关掉 */}
            <If
              when={
                ai()?.status === "loading" &&
                (!!machineText() || dictGroups().length > 0) &&
                !aiParsed().groups.length &&
                !entries().length
              }
            >
              <Text testID="more-pending" class="text-ink-muted" style={{ fontSize: 12, lineHeight: 18 }}>
                {`更多释义 · ${waitingText()}`}
              </Text>
            </If>

            {/* 模型没按格式回复（解析不出义项、也没有「本句」）时原样显示 */}
            <If
              when={
                !groups().length && !entries().length && !notes().length &&
                !aiParsed().sound && !aiParsed().pinyin && !!aiText()
              }
            >
              <Text class="text-ink" style={body()}>
                {aiText()}
              </Text>
            </If>
          </View>
        </If>

        {/* 流式输出中用一整段 Text（不按词拆成大量节点）；结束后再按词换行，避免长译文每次刷新都重建几百个节点 */}
        <If when={props.mode === "sentence" && !!sentenceText()}>
          <If
            when={ai()?.status !== "loading"}
            else={
              <Text class="text-ink" style={{ fontSize: px() + 1, lineHeight: lineOf(px() + 1) }}>
                {sentenceText()}
              </Text>
            }
          >
            <WordWrapText text={sentenceText()} class="text-ink" style={{ fontSize: px() + 1, lineHeight: lineOf(px() + 1) }} />
          </If>
        </If>

        <If when={!hasBody()}>
          <If when={settled() && props.slots.every(hiddenError)} else={
            <Text testID="lookup-status" class="text-ink-muted" style={{ fontSize: 13, lineHeight: 20 }}>
              {settled() ? "没有查到结果" : waitingText()}
            </Text>
          }>
            <ServiceHelp query={props.query} retry={props.retry} />
          </If>
        </If>

        {/* 模型失败（额度用完、限流、断网、超时等）要说出来，不能悄悄只剩机翻；界面上不出现「AI」字样 */}
        <If when={ai()?.status === "error"}>
          <Text class="mt-1 text-ink-muted" style={{ fontSize: 12, lineHeight: 18 }}>
            {errorText(ai()?.error)}
          </Text>
        </If>
      </Section>

      {/* 例句（有道词典）：英文衬线体，中文浅墨色 */}
      <If when={props.mode === "translation" && examples().length > 0}>
        <View class="mt-3">
          <Section title="例句" testID="section-examples">
            <View class="gap-2.5">
              <Each of={examples()} key={(ex) => ex.en}>
                {(ex) => (
                  <View class="gap-0.5">
                    <WordWrapText
                      text={ex().en}
                      class="text-ink"
                      style={{ fontFamily: READING_SERIF, fontSize: px(), lineHeight: lineOf(px()) }}
                    />
                    <WordWrapText
                      text={ex().zh}
                      class="text-ink-muted"
                      style={{ fontSize: px() - 1, lineHeight: lineOf(px() - 1) }}
                    />
                  </View>
                )}
              </Each>
            </View>
          </Section>
        </View>
      </If>
    </View>
  );
}
