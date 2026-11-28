// 弹框正文（旧版 Views/Definition.xaml + Controls/Block.xaml）：
// 按原版顺序一节接一节：GPT → 释义 → 例句 → 有道翻译 → 百度翻译（额外的免费源排在后面）。
// 每节标题左边 2px 强调色竖条、13px 半粗小标题；内容字号跟随「弹框字号」档位（12/13/15/17），
// 来源之间不再各占一张玻璃卡，也没有每源复制按钮——复制统一在标题栏。
import { Text, View, signal, type JSX } from "nsh";
import { Button, Icon } from "../ui";
import type { Slot } from "../lookup";
import { providerLabel, type ProviderId } from "../providers";
import { errorText, type TextScale } from "./ResultCard";
import { settings } from "../settings";
import { mergeSenses, parseAiSenses } from "../senses";

const FONT: Record<TextScale, number> = { sm: 12, md: 13, lg: 15, xl: 17 };
const lineOf = (px: number) => Math.round(px * 1.5);

/** 一节：竖条 + 标题（加载时右侧省略号）+ 内容 */
function Section(props: { title: string; loading?: boolean; testID?: string; source?: string; children?: JSX.Element | JSX.Element[] }) {
  return (
    <View testID={props.testID} class="pb-2.5">
      <View class="flex-row items-center gap-1.5">
        <View class="w-0.5 self-stretch rounded-full bg-warning" />
        <Text class="font-semibold text-muted-foreground" style={{ fontSize: 13, lineHeight: 18, paddingTop: 2, paddingBottom: 2 }}>
          {props.title}
        </Text>
        <If when={props.loading}>
          <View class="animate-pulse motion-reduce:animate-none">
            <Icon name="ellipsis" size="sm" tone="muted" />
          </View>
        </If>
        <If when={props.source}>
          <View class="flex-1" />
          <Text class="text-muted-foreground" style={{ fontSize: 11, lineHeight: 16 }}>
            {props.source}
          </Text>
        </If>
      </View>
      <If when={props.children}>
        <View style={{ marginTop: 5 }} selectable>
          {props.children}
        </View>
      </If>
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

function hasContent(slot: Slot): boolean {
  if (slot.status === "loading") return true;
  if (slot.status !== "ok") return false;
  return !!(slot.value?.lines?.length || slot.value?.examples?.length);
}

export function DefinitionView(props: { slots: Slot[]; scale?: TextScale }) {
  const px = FONT[props.scale ?? "md"];
  const body = () => ({ fontSize: px, lineHeight: lineOf(px) });
  const byId = (id: ProviderId) => props.slots.find((s) => s.id === id);
  /** 源存在、且不是「不是单词 / 未配置」这类不适用错误 */
  const usable = (id: ProviderId) => {
    const s = byId(id);
    return s && !hiddenError(s) ? s : undefined;
  };
  const visible = (id: ProviderId) => {
    const s = usable(id);
    return !!s && hasContent(s);
  };
  const dictcn = usable("dictcn");
  const meanings = dictcn?.status === "ok" ? (dictcn.value?.lines ?? []) : [];
  const examples = dictcn?.status === "ok" ? (dictcn.value?.examples ?? []) : [];
  const ai = usable("ai");
  const aiText = () =>
    ai?.status === "loading" ? (ai.partial ?? "") : ai?.status === "ok" ? textOf(ai) : "";

  const anyShown = () =>
    !!ai ||
    meanings.length > 0 ||
    examples.length > 0 ||
    visible("youdao") ||
    visible("baidu") ||
    visible("mymemory");

  return (
    <View>
      {/* GPT：始终显示（未配置时不占位） */}
      <If when={ai}>
        <Section title="GPT" testID="section-gpt" loading={ai?.status === "loading" && !aiText()}>
          <If when={aiText()}>
            <Text class="text-foreground" style={body()}>
              {aiText()}
            </Text>
          </If>
          <If when={ai?.status === "error" && !hiddenError(ai)}>
            <Text class="text-muted-foreground" style={{ fontSize: 12, lineHeight: 18 }}>
              {errorText(ai?.error)}
            </Text>
          </If>
        </Section>
      </If>

      {/* 释义 / 例句：原版只在有内容时占位 */}
      <If when={meanings.length}>
        <Section title="释义" testID="section-meaning">
          <View class="gap-0.5">
            <Each of={meanings} key={(l) => `${l.pos ?? ""}|${l.text}`}>
              {(line) => (
                <Text class="text-foreground" style={body()}>
                  <If when={line().pos}>
                    <Text class="text-muted-foreground">{line().pos} </Text>
                  </If>
                  {line().text}
                </Text>
              )}
            </Each>
          </View>
        </Section>
      </If>

      <If when={examples.length}>
        <Section title="例句" testID="section-examples">
          <View class="gap-1.5">
            <Each of={examples.slice(0, settings().exampleCount)} key={(ex) => ex.en}>
              {(ex) => (
                <View class="mb-1.5">
                  <Text class="text-foreground" style={body()}>
                    {ex().en}
                  </Text>
                  <View class="mt-0.5 border-l-2 border-border pl-2">
                    <Each of={ex().zh}>
                      {(z) => (
                        <Text class="text-muted-foreground" style={{ fontSize: px - 1, lineHeight: lineOf(px - 1) }}>
                          {z()}
                        </Text>
                      )}
                    </Each>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </Section>
      </If>

      {/* 有道 / 百度 / 其余免费源：有内容或加载中时显示 */}
      <If when={visible("youdao")}>
        <Section title="有道翻译" testID="section-youdao" loading={byId("youdao")?.status === "loading" && !textOf(byId("youdao"))}>
          <Text class="text-foreground" style={body()}>
            {textOf(byId("youdao"))}
          </Text>
        </Section>
      </If>

      <If when={visible("baidu")}>
        <Section title="百度翻译" testID="section-baidu" loading={byId("baidu")?.status === "loading" && !textOf(byId("baidu"))}>
          <Text class="text-foreground" style={body()}>
            {textOf(byId("baidu"))}
          </Text>
        </Section>
      </If>

      <If when={visible("mymemory")}>
        <Section title="翻译" testID="section-mymemory" loading={byId("mymemory")?.status === "loading" && !textOf(byId("mymemory"))}>
          <Text class="text-foreground" style={body()}>
            {textOf(byId("mymemory"))}
          </Text>
        </Section>
      </If>


      <If when={!anyShown()}>
        <Text class="text-muted-foreground" style={{ fontSize: 13, lineHeight: 20 }}>
          没有查到结果
        </Text>
      </If>
    </View>
  );
}

/** 供测试/页面复用的字号映射（与弹框字号档位一致） */
export function bodyFontSize(scale: TextScale): number {
  return FONT[scale];
}

export type ResultMode = "translation" | "sentence";

/**
 * 弹框结果：普通源与 AI 合并成同一块。
 * 普通源先返回就立即显示；AI 文本流式到达后直接续在下面，不再单独分节。
 * props 是响应式 getter，组件体只执行一次，所以全部用函数在 JSX 里现取。
 */
export function PrimarySections(props: {
  mode: ResultMode;
  primary: Slot | null;
  ai: Slot | null;
  slots: Slot[];
  scale?: TextScale;
}) {
  const px = FONT[props.scale ?? "md"];
  const body = () => ({ fontSize: px, lineHeight: lineOf(px) });
  const usable = (s: Slot | null) => (s && !hiddenError(s) ? s : null);
  const primary = () => usable(props.primary);
  const ai = () => usable(props.ai);
  const allLines = () => valueLines(primary() ?? undefined);
  /** dict.cn 返回的同一词性里多个义项用「；」连接，这里按词性分组后用「；」并回一行，省地方 */
  const senses = (text: string) =>
    text
      .split("；")
      .map((x) => x.trim())
      .filter(Boolean);
  /** 默认最多展示 6 条义项，避免 record/deep 这类多义词刷屏；可展开看全部 */
  const expanded = signal(false);
  const MAX_MEANINGS = () => (expanded() ? 999 : 6);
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
    let left = MAX_MEANINGS();
    for (const g of out) {
      g.senses = g.senses.slice(0, Math.max(0, left));
      left -= g.senses.length;
    }
    return out.filter((g) => g.senses.length);
  };
  const aiParsed = () => parseAiSenses(aiText());
  /** 词典义项在前，AI 义项按词性并进同一组（同词性、去重、限量） */
  const groups = () => mergeSenses(baseGroups(), aiParsed().groups);
  const totalSenses = () => allLines().reduce((n, l) => n + senses(l.text).length, 0);
  const truncated = () => !expanded() && totalSenses() > MAX_MEANINGS();
  const examples = () => (primary()?.status === "ok" ? (primary()!.value?.examples ?? []) : []);
  const dict = () => primary()?.id === "dictcn";
  const machineText = () =>
    primary() && !dict() && primary()!.status === "ok" ? textOf(primary() ?? undefined) : "";
  const aiText = () => {
    const a = ai();
    if (!a) return "";
    if (a.status === "loading") return a.partial ?? "";
    return a.status === "ok" ? textOf(a) : "";
  };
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
  const hasBody = () =>
    props.mode === "sentence"
      ? !!sentenceText()
      : !!(groups().length || machineText() || examples().length || aiText());
  const title = () => (props.mode === "sentence" || !dict() ? "翻译" : "释义");

  return (
    <View>
      <Section
        title={title()}
        testID={props.mode === "sentence" ? "section-sentence" : "section-primary"}
        loading={busy()}
      >
        <If when={props.mode === "translation"}>
          <If when={groups().length}>
            <View class="gap-2">
              <Each of={groups()} key={(g) => g.pos}>
                {(g) => (
                  <View class="gap-0.5">
                    <If when={!!g().pos}>
                      <Text class="text-xs font-medium text-muted-foreground">{g().pos}</Text>
                    </If>
                    <Text class="text-foreground" style={body()}>
                      {g().senses.join("；")}
                    </Text>
                  </View>
                )}
              </Each>
              <View class="flex-row">
                <If when={truncated()}>
                  <Button
                    variant="ghost"
                    size="sm"
                    testID="toggle-more-senses"
                    class="self-start"
                    label="展开全部释义"
                    onPress={() => expanded.set(true)}
                  />
                </If>
                <If when={expanded()}>
                  <Button
                    variant="ghost"
                    size="sm"
                    testID="collapse-senses"
                    class="self-start"
                    label="收起"
                    onPress={() => expanded.set(false)}
                  />
                </If>
              </View>
            </View>
          </If>
          <If when={!!groups().length && aiParsed().notes.length}>
            <View class="mt-1">
              <Each of={aiParsed().notes}>
                {(n) => (
                  <Text class="text-xs text-muted-foreground" style={{ lineHeight: 18 }}>
                    {n()}
                  </Text>
                )}
              </Each>
            </View>
          </If>
          <If when={!!machineText()}>
            <Text class="text-foreground" style={body()}>
              {machineText()}
            </Text>
          </If>
          <If when={examples().length}>
            <View class="mt-2 gap-1">
              <Text class="text-muted-foreground" style={{ fontSize: 12, lineHeight: 16 }}>
                例句
              </Text>
              <Each of={examples().slice(0, settings().exampleCount)} key={(ex) => ex.en}>
                {(ex) => (
                  <View class="mb-1.5">
                    <Text class="text-foreground" style={body()}>
                      {ex().en}
                    </Text>
                    <View class="mt-0.5 border-l-2 border-border pl-2">
                      <Text class="text-muted-foreground" style={{ fontSize: px - 1, lineHeight: lineOf(px - 1) }}>
                        {ex().zh.join(" ")}
                      </Text>
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </If>

        <If when={props.mode === "sentence" && !!sentenceText()}>
          <Text class="text-foreground" style={body()}>
            {sentenceText()}
          </Text>
        </If>

        <If when={props.mode === "translation" && !groups().length && !!aiText()}>
          <View class="mt-2">
            <Text class="text-foreground" style={body()}>
              {aiText()}
            </Text>
          </View>
        </If>

        <If when={!hasBody()}>
          <Text class="text-muted-foreground" style={{ fontSize: 13, lineHeight: 20 }}>
            {settled() ? "没有查到结果" : "查询中…"}
          </Text>
        </If>
      </Section>
    </View>
  );
}
