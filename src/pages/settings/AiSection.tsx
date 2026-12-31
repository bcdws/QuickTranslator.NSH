import { cleanup, computed, signal, Text, View, type JSX, type Signal } from "nsh";
import { parseExtraParams, testAiConnection } from "../../ai";
import { DEFAULT_AI_PROMPT, DEFAULT_SENTENCE_PROMPT, patchSettings, settings, type AiSettings } from "../../settings";
import { clearUsage, usageFilePath, usageSummary, PURPOSE_LABEL, type AiPurpose, type TokenUsage } from "../../store/usage";
import { Button, Field, Group, Row, SectionTitle, Segmented, Surface, TextArea, TextField, confirm } from "../../ui";
import { errorText, formatTime } from "../../util";
import { createConnectionTest, TestResult } from "./connectionTest";

type AiForm = Omit<AiSettings, "maxTokens"> & { maxTokens: string };
type PromptKey = "prompt" | "sentencePrompt";

function endpointError(text: string): string {
  if (!text.trim()) return "";
  const url = URL.parse(text.trim());
  if (!url || !url.host || !["http:", "https:"].includes(url.protocol)) return "请填写完整的 HTTP 或 HTTPS 地址";
  if (url.username || url.password) return "请移除地址中的账号和密码，在 API Key 中填写密钥";
  if (url.search || url.hash) return "请填写不含查询参数和片段的接口地址";
  if (/\/chat\/completions\/*$/i.test(url.pathname)) return "程序会自动添加 /chat/completions，请去掉这段路径";
  return "";
}

// 服务商的原始错误可能包含密钥或请求内容，测试结果只显示可操作的提示。
function testError(error: unknown): string {
  const message = errorText(error);
  if (/^HTTP (401|403)/.test(message)) return "认证失败，请检查 API Key 和模型权限。";
  if (/^HTTP (400|404)/.test(message)) return "请求被拒绝，请检查接口地址和模型名称。";
  if (/^HTTP 429/.test(message)) return "请求受限，请检查服务额度或稍后再试。";
  if (message === "ai-timeout") return "接口响应超时，请稍后再试。";
  if (message === "empty-response") return "未收到文本，请检查模型是否支持流式回复。";
  return "连接失败，请检查网络、接口地址和模型名称。";
}

/** 草稿归设置窗口所有，切换到用量统计或其他分区时保留未提交的内容。 */
export function createAiDraft() {
  const pending = signal<AiForm | null>(null);
  const saved = (): AiForm => ({ ...settings().ai, maxTokens: String(settings().ai.maxTokens) });
  const value = computed(() => pending() ?? saved());
  const dirty = () => pending() !== null;
  const previous = { prompt: signal<string | null>(null), sentencePrompt: signal<string | null>(null) };
  const connectionTest = createConnectionTest(async (signal) => {
    await testAiConnection(connection(), signal);
    return "连接成功，模型已回复。";
  }, testError);
  const reset = () => {
    connectionTest.clear();
    pending.set(null);
    previous.prompt.set(null);
    previous.sentencePrompt.set(null);
  };
  const set = (patch: Partial<AiForm>) => {
    if ("endpoint" in patch || "apiKey" in patch || "model" in patch) connectionTest.clear();
    const next = { ...value(), ...patch };
    const current = saved();
    pending.set((Object.keys(next) as (keyof AiForm)[]).some((key) => next[key] !== current[key]) ? next : null);
  };
  const connection = () => {
    const { endpoint, apiKey, model } = value();
    return { endpoint: endpoint.trim(), apiKey: apiKey.trim(), model: model.trim() };
  };
  const keyHint = () => {
    const { endpoint, apiKey } = connection();
    const saved = settings().ai;
    if (!apiKey || apiKey !== saved.apiKey.trim() || !endpoint || endpointError(endpoint)) return "";
    const url = URL.parse(endpoint)!;
    return url.origin !== URL.parse(saved.endpoint.trim())?.origin
      ? `接口地址已变更。测试或应用后，原密钥将用于 ${url.origin}。请确认密钥与服务匹配。`
      : "";
  };
  const errors = computed(() => {
    const v = value();
    const n = Number(v.maxTokens);
    return {
      endpoint: endpointError(v.endpoint),
      model: v.model.trim() ? "" : "请填写模型名称",
      prompt: v.prompt.trim() ? "" : "请填写单词提示词或恢复默认",
      sentencePrompt: v.sentencePrompt.trim() ? "" : "请填写句子提示词或恢复默认",
      maxTokens: /^\d+$/.test(v.maxTokens.trim()) && n >= 100 && n <= 64000 ? "" : "请输入 100 到 64000 之间的整数",
      extraParams: parseExtraParams(v.extraParams) ? "" : "请填写有效的 JSON 对象或留空",
    };
  });
  const valid = () => !Object.values(errors()).some(Boolean);
  const canTest = () => !!value().endpoint.trim() && !errors().endpoint && !errors().model && !connectionTest.testing();
  const resetOcr = () => !value().endpoint.trim() && settings().shot.ocr === "ai";
  const apply = () => {
    if (!dirty() || !valid()) return;
    const ai = { ...value(), ...connection(), maxTokens: Number(value().maxTokens) };
    patchSettings({ ai, ...(resetOcr() && { shot: { ...settings().shot, ocr: "local" as const } }) });
    reset();
  };
  return {
    ...connectionTest, dirty, reset, value, set, keyHint, errors, valid, canTest, resetOcr, apply,
    promptsOpen: signal(false), advancedOpen: signal(false), previous, view: signal<"config" | "usage">("config"),
  };
}

type AiSectionProps = { draft: ReturnType<typeof createAiDraft>; toast: (text: string) => void };

function PromptField(props: { draft: AiSectionProps["draft"]; kind: PromptKey }) {
  const d = props.draft;
  const word = props.kind === "prompt";
  const original = word ? DEFAULT_AI_PROMPT : DEFAULT_SENTENCE_PROMPT;
  const label = word ? "单词提示词" : "句子提示词";
  const current = () => d.value()[props.kind];
  const previous = d.previous[props.kind];
  const change = (text: string) => {
    previous.set(null);
    d.set({ [props.kind]: text });
  };
  const restore = () => {
    const undo = previous();
    if (undo !== null) change(undo);
    else {
      previous.set(current());
      d.set({ [props.kind]: original });
    }
  };
  return (
    <Field
      label={label}
      error={d.errors()[props.kind]}
      action={
        <Button
          testID={word ? "ai-reset-prompt" : "ai-reset-sentence-prompt"}
          size="sm"
          variant="ghost"
          icon="rotateCcw"
          label={previous() === null ? "恢复默认" : "撤销恢复"}
          accessibilityLabel={`${previous() === null ? "恢复默认" : "撤销恢复"}${label}`}
          disabled={previous() === null && current() === original}
          onPress={restore}
        />
      }
    >
      <TextArea
        testID={word ? "prompt-input" : "sentence-prompt-input"}
        accessibilityLabel={label}
        invalid={!!d.errors()[props.kind]}
        value={current()}
        onChange={change}
        minLines={4}
        maxLines={9}
      />
    </Field>
  );
}

type FormKey = Exclude<keyof AiForm, PromptKey>;

/** 一项配置：标签 + 单行输入（给了 lines 时是多行）+ 说明或错误 */
function AiField(props: AiConfigProps & {
  name: FormKey; testID: string; label: string; description?: string; placeholder?: string; secret?: boolean; lines?: [min: number, max: number];
}) {
  const d = props.draft;
  const error = () => (d.errors() as Partial<Record<FormKey, string>>)[props.name];
  const input = () => ({
    testID: props.testID, accessibilityLabel: props.label, mono: true, invalid: !!error(), placeholder: props.placeholder,
    value: d.value()[props.name], onChange: (text: string) => d.set({ [props.name]: text }),
  });
  return (
    <Field label={props.label} error={error()} description={props.description}>
      {props.lines ? <TextArea {...input()} minLines={props.lines[0]} maxLines={props.lines[1]} /> : <TextField {...input()} secret={props.secret} />}
    </Field>
  );
}

/** 可收起的一组：收起时把里面的错误显示在标题行上 */
function Fold(props: { title: string; action: string; testID: string; open: Signal<boolean>; error?: string; children: JSX.Element }) {
  const action = () => (props.open() ? "收起" : props.action);
  return (
    <>
      <Row label={props.title} error={props.open() ? "" : props.error}>
        <Button testID={props.testID} size="sm" variant="ghost" label={action()} accessibilityLabel={action() + props.title}
          onPress={() => props.open.update((open) => !open)} />
      </Row>
      <If when={props.open()}>
        <View class="gap-3 px-3 pb-3">{props.children}</View>
      </If>
    </>
  );
}

type AiConfigProps = Pick<AiSectionProps, "draft">;

function AiConfig(props: AiConfigProps) {
  const d = props.draft;
  const errors = d.errors;
  cleanup(d.stop);
  return (
    <View class="gap-4">
      <Group>
        <View class="gap-3 p-3">
          <AiField draft={d} name="endpoint" testID="endpoint-input" label="接口地址" placeholder="https://api.example.com/v1"
            description="使用 OpenAI 兼容接口。留空并应用即可停用 AI。" />
          <AiField draft={d} name="apiKey" testID="apikey-input" label="API Key" placeholder="sk-…" secret description={d.keyHint()} />
          <AiField draft={d} name="model" testID="model-input" label="模型" placeholder="模型名称" />
          <View class="flex-row items-center gap-2">
            <Button testID="ai-test" size="sm" label={d.testing() ? "测试中…" : "测试连接"} disabled={!d.canTest()} loading={d.testing()} onPress={() => void d.test()} />
            <Text class="flex-1 text-xs text-muted-foreground">使用上方配置发送一条短消息，可能产生费用。</Text>
          </View>
          <TestResult testID="ai-test-result" result={d.result()} />
        </View>
      </Group>
      <Group>
        <Fold title="提示词" action="编辑" testID="ai-prompts-toggle" open={d.promptsOpen} error={errors().prompt || errors().sentencePrompt}>
          <Text class="text-xs text-muted-foreground">可插入 {"{word}"} 查询内容、{"{context}"} 所在句子、{"{title}"} 窗口标题。句子提示词也用于短语和段落。</Text>
          <PromptField draft={d} kind="prompt" />
          <PromptField draft={d} kind="sentencePrompt" />
        </Fold>
        <Fold title="高级设置" action="展开" testID="ai-advanced-toggle" open={d.advancedOpen} error={errors().maxTokens || errors().extraParams}>
          <AiField draft={d} name="maxTokens" testID="max-tokens-input" label="最大 Token" description="回答长度上限包含思考过程，建议不低于 2000。" />
          <AiField draft={d} name="extraParams" testID="extra-params-input" label="额外参数" lines={[2, 8]}
            placeholder={'{"thinking":{"type":"disabled"}}'} description="JSON 中的同名字段会覆盖请求参数。一般留空即可。" />
        </Fold>
      </Group>
    </View>
  );
}

/** 始终留在滚动区外，编辑两段长提示词时也能直接应用或取消。 */
export function AiActions(props: AiSectionProps) {
  const d = props.draft;
  const hint = () => {
    if (!d.dirty()) return settings().ai.endpoint.trim() ? `当前模型 · ${settings().ai.model}` : "尚未配置接口";
    if (!d.valid()) return Object.values(d.errors()).find(Boolean);
    return d.resetOcr() ? "停用 AI 后，截图识别将改用本地模型。" : "更改将在应用后生效";
  };
  return (
    <View class="flex-row items-center gap-2 border-t border-border px-5 py-3">
      <Text class="flex-1 text-xs text-muted-foreground" style={{ numberOfLines: 2 }}>{hint()}</Text>
      <Button testID="ai-cancel" variant="ghost" label="取消" disabled={!d.dirty()} onPress={d.reset} />
      <Button testID="ai-apply" variant="primary" label="应用" disabled={!d.dirty() || !d.valid()}
        onPress={() => {
          d.apply();
          props.toast("已应用 AI 模型配置");
        }}
      />
    </View>
  );
}

const number = (v: number) => v.toLocaleString("zh-CN");

function UsageRow(props: { label: string; u: TokenUsage; strong?: boolean }) {
  const cells = () => [props.u.requests, props.u.prompt, props.u.completion, props.u.prompt + props.u.completion];
  return (
    <View class="h-8 flex-row items-center border-b border-border px-2">
      <Text class={`flex-1 text-xs text-foreground ${props.strong ? "font-medium" : ""}`}>{props.label}</Text>
      <Each of={cells()}>
        {(n) => (
          <Text class={`flex-1 text-right text-xs font-mono ${props.strong ? "text-foreground" : "text-muted-foreground"}`}>{number(n())}</Text>
        )}
      </Each>
    </View>
  );
}

const purposeSummary = (byPurpose: Record<AiPurpose, TokenUsage>) =>
  (["lookup", "examples", "ocr"] as const)
    .filter((p) => byPurpose[p].requests)
    .map((p) => `${PURPOSE_LABEL[p]} ${number(byPurpose[p].requests)} 次，${number(byPurpose[p].prompt + byPurpose[p].completion)} Token`)
    .join("；");

function AiUsage(props: { toast: (text: string) => void }) {
  const summary = computed(() => usageSummary());
  const clear = async () => {
    if (await confirm({ title: "清空 AI 用量统计？", description: "清空后无法恢复。", confirmLabel: "清空", destructive: true })) {
      clearUsage();
      props.toast("已清空用量统计");
    }
  };
  return (
    <View class="gap-4">
      <If when={summary().all.requests} else={<Text class="text-sm text-muted-foreground">还没有记录。</Text>}>
        <Surface variant="card" padding="none" class="overflow-hidden">
          <View class="h-8 flex-row items-center border-b border-border bg-muted px-2">
            <View class="flex-1" />
            <Each of={["调用次数", "输入 Token", "输出 Token", "合计"]}>
              {(title) => <Text class="flex-1 text-right text-xs text-muted-foreground">{title()}</Text>}
            </Each>
          </View>
          <UsageRow label="今天" u={summary().today} />
          <UsageRow label="近 7 天" u={summary().last7} />
          <UsageRow label="近 30 天" u={summary().last30} />
          <UsageRow label="全部" u={summary().all} strong />
        </Surface>
        <Text class="text-xs text-muted-foreground">{purposeSummary(summary().byPurpose)}</Text>
        <Text class="text-xs text-muted-foreground">
          {summary().since ? `统计自 ${formatTime(summary().since!)}。` : ""}
          {summary().all.estimated ? `其中 ${summary().all.estimated} 次是按字数估算的。` : ""}
          以 AI 服务返回的数据为准，可能与服务商账单略有出入。数据只保存在本机：{usageFilePath()}
        </Text>
        <Button size="sm" icon="trash" label="清空统计" class="self-start" onPress={() => void clear()} />
      </If>
    </View>
  );
}

export function AiSection(props: AiSectionProps) {
  const view = props.draft.view;
  cleanup(() => view.set("config"));
  return (
    <View class="gap-4">
      <SectionTitle
        level="page"
        title="AI 模型"
        trailing={
          <Segmented
            size="sm"
            testID="ai-view"
            accessibilityLabel="AI 模型视图"
            options={[
              { value: "config", label: "配置" },
              { value: "usage", label: "用量统计" },
            ]}
            value={view()}
            onChange={(v) => view.set(v as "config" | "usage")}
          />
        }
      />
      <If when={view() === "config"} else={<AiUsage toast={props.toast} />}>
        <AiConfig draft={props.draft} />
      </If>
    </View>
  );
}
