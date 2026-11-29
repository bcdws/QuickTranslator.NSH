// 弹框正文：按纸质词典排版。
// - 小节标题是浅墨色小字 + 一条细线（「释义」「例句」「译文」），不画卡片、竖条或底色
// - 「本句：…」（AI 给出的当前语境含义）放最前
// - 词性用衬线斜体缩写（n. v. adj.），释义悬挂在词性右边；英文例句用衬线体，中文译文用浅墨色
// - 正文字号跟随「弹框字号」档位，行距 1.7，读起来松一些
// 普通源先到先显示，AI 文本流式到达后并进同一块。
import { Text, View, type JSX } from "nsh";
import { Icon, WordWrapText } from "../ui";
import { READING_SERIF } from "../ui/fonts";
import type { Slot } from "../lookup";
import { errorText, type TextScale } from "./ResultCard";
import { settings } from "../settings";
import { mergeSenses, parseAiSenses, posKey } from "../senses";

const FONT: Record<TextScale, number> = { sm: 13, md: 14, lg: 16, xl: 18 };
const lineOf = (px: number) => Math.round(px * 1.7);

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
  return slot?.status === "error" && /not-a-word|not-configured/.test(slot.error ?? "");
}

function valueLines(slot?: Slot): { pos?: string; text: string }[] {
  return slot?.status === "ok" ? (slot.value?.lines ?? []) : [];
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
 * 弹框结果：普通源与 AI 合并成同一块。
 * props 是响应式 getter，组件体只执行一次，所以全部用函数在 JSX 里现取。
 */
export function PrimarySections(props: {
  mode: ResultMode;
  primary: Slot | null;
  ai: Slot | null;
  slots: Slot[];
  scale?: TextScale;
}) {
  const px = () => FONT[props.scale ?? "md"];
  const body = () => ({ fontSize: px(), lineHeight: lineOf(px()) });
  const usable = (s: Slot | null) => (s && !hiddenError(s) ? s : null);
  const primary = () => usable(props.primary);
  const ai = () => usable(props.ai);
  const dict = () => primary()?.id === "dictcn";
  // 只有词典（dict.cn）的义项按词性分组；机翻源的整句结果走 machineText，
  // 否则同一段机翻会显示两遍，且它没有词性，会把 AI 的分词性义项全部挡掉
  const allLines = () => (dict() ? valueLines(primary() ?? undefined) : []);
  /** dict.cn 返回的同一词性里多个义项用「；」连接，这里按词性分组后用「；」并回一行，省地方 */
  const senses = (text: string) =>
    text
      .split("；")
      .map((x) => x.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  /** 每个词性：普通源最多 4 条、AI 最多 3 条，合计最多 7 条，避免刷屏 */
  const MAX_BASE_PER_GROUP = 4;
  const baseGroups = () => {
    const out: { pos: string; senses: string[] }[] = [];
    for (const l of allLines()) {
      const pos = (l.pos ?? "").trim();
      let g = out.find((x) => x.pos === pos);
      if (!g) {
        g = { pos, senses: [] };
        out.push(g);
      }
      g.senses.push(...senses(l.text));
    }
    for (const g of out) g.senses = g.senses.slice(0, MAX_BASE_PER_GROUP);
    return out.filter((g) => g.senses.length);
  };
  const aiText = () => {
    const a = ai();
    if (!a) return "";
    if (a.status === "loading") return a.partial ?? "";
    return a.status === "ok" ? textOf(a) : "";
  };
  const aiParsed = () => parseAiSenses(aiText());
  /** 词典义项在前，AI 义项按词性并进同一组（同词性、去重；每组普通 4 + AI 3，最多 7） */
  const groups = () => mergeSenses(baseGroups(), aiParsed().groups, { maxPerGroup: 7, maxExtraPerGroup: 3 });
  const examples = () => (primary()?.status === "ok" ? (primary()!.value?.examples ?? []) : []);
  const machineText = () =>
    primary() && !dict() && primary()!.status === "ok" ? textOf(primary() ?? undefined) : "";
  const ordinary = () => props.slots.filter((s) => s.id !== "ai");
  /** 句子：模型译文优先，模型没配/失败时退回最先返回的机翻 */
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
      : !!(groups().length || notes().length || machineText() || aiText());
  const title = () => (props.mode === "sentence" || !dict() ? "译文" : "释义");

  return (
    <View>
      <Section title={title()} testID={props.mode === "sentence" ? "section-sentence" : "section-primary"} loading={busy()}>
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

            <If when={!!machineText()}>
              <WordWrapText text={machineText()} class="text-ink" style={body()} />
            </If>

            {/* 模型没按格式回复（解析不出义项、也没有「本句」）时原样显示 */}
            <If when={!groups().length && !notes().length && !!aiText()}>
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
          <Text class="text-ink-muted" style={{ fontSize: 13, lineHeight: 20 }}>
            {settled() ? "没有查到结果" : "查询中…"}
          </Text>
        </If>

        {/* AI 失败（额度用完、限流、断网等）要说出来，不能悄悄只剩机翻 */}
        <If when={ai()?.status === "error"}>
          <Text class="mt-1 text-ink-muted" style={{ fontSize: 12, lineHeight: 18 }}>
            {`AI：${errorText(ai()?.error)}`}
          </Text>
        </If>
      </Section>

      {/* 例句：英文衬线体，中文浅墨色 */}
      <If when={props.mode === "translation" && examples().length > 0 && settings().exampleCount > 0}>
        <View class="mt-3">
          <Section title="例句" testID="section-examples">
            <View class="gap-2.5">
              <Each of={examples().slice(0, settings().exampleCount)} key={(ex) => ex.en}>
                {(ex) => (
                  <View class="gap-0.5">
                    <WordWrapText
                      text={ex().en}
                      class="text-ink"
                      style={{ fontFamily: READING_SERIF, fontSize: px(), lineHeight: lineOf(px()) }}
                    />
                    <WordWrapText
                      text={ex().zh.join(" ")}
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
