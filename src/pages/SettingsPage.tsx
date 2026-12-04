// 设置窗口：左侧导航（常规 / 模型配置 / 关于），右侧内容淡入。改动即时生效并自动保存。
// 版式：iOS 分组列表（Group / Row）。动效：导航选中块弹簧滑动（SideTabs 原生 indicator）；切换分区时内容上浮 4pt 淡入（labelIn）。
import { createMotion, effect, signal, Scroll, Text, View, appInfo, openUrl, type ViewRef } from "nsh";
import {
  Button,
  Field,
  Group,
  IconButton,
  Icon,
  SectionTitle,
  Segmented,
  Select,
  SideTabs,
  Slider,
  Surface,
  Switch,
  ProgressBar,
  Row,
  TextArea,
  TextField,
  confirm,
  createToaster,
  motion,
} from "../ui";
import { parseExtraParams } from "../ai";
import { clearUsage, usageFilePath, usageSummary, PURPOSE_LABEL, type AiPurpose, type TokenUsage } from "../store/usage";
import { formatTime, openFolder } from "../export";
import { logServerUrl } from "../helperProc";
import { THEME_OPTIONS } from "../theme";
import {
  PROVIDER_IDS,
  setProviderEnabled,
  type ProviderKey,
  DEFAULT_AI_PROMPT,
  DEFAULT_SENTENCE_PROMPT,
  MOUSE_BUTTON_LABEL, dataDir, formatHotkey, hotkeyFromKey, saveError, settings, updateSettings, type MouseButtonName, type OcrEngine } from "../settings";
import { setShotHotkeyPaused, shotHotkeyOk } from "../shotProc";
import { launchAtLogin, setLaunchAtLogin } from "../launch";
import { checkForUpdatesNow, download, installLater, installNow, skipVersion, updateProgress, updateState } from "../update";
import { currentSettingsSection, setSettingsSection, type SettingsSection } from "../store/nav";
import { syncConfigured, syncNow, syncStatus, testSyncTarget, type SyncStatus } from "../sync";
import { providerLabel } from "../providers";

const BUTTON_OPTIONS = (Object.keys(MOUSE_BUTTON_LABEL) as MouseButtonName[]).map((value) => ({ value, label: MOUSE_BUTTON_LABEL[value] }));

type Section = SettingsSection;

const SECTIONS: { value: Section; label: string; icon: "settings" | "sparkles" | "languages" | "info" | "listChecks" | "refresh" }[] = [
  { value: "general", label: "常规", icon: "settings" },
  { value: "providers", label: "翻译源", icon: "listChecks" },
  { value: "ai", label: "模型配置", icon: "sparkles" },
  { value: "sync", label: "收藏同步", icon: "refresh" },
  { value: "about", label: "关于", icon: "info" },
];

const FONT_OPTIONS = [
  { value: "sm", label: "小" },
  { value: "md", label: "标准" },
  { value: "lg", label: "大" },
  { value: "xl", label: "特大" },
];

// ---------- 截图快捷键录制：点一下输入框，按下组合键 ----------

const hotkeyError = signal("");

/** 获得焦点就是在录制：注销当前的截图快捷键（不然按下它会直接截图），截住所有按键；按下可用的组合就保存并结束 */
function HotkeyRecorder(props: { value: string; onChange: (hotkey: string) => void }) {
  const recording = signal(false);
  let box: ViewRef | undefined;
  const finish = () => box?.blur();
  return (
    <View class="flex-row items-center gap-1">
      <View
        ref={(r) => (box = r)}
        testID="shot-hotkey-input"
        accessibilityLabel="截图快捷键：点一下，再按下组合键"
        focusable
        onPress={() => box?.focus()}
        class="h-8 w-40 flex-row items-center rounded-(--radius) bg-fill px-2.5 focus:ring-2 focus:ring-ring"
        classList={{ "inset-ring inset-ring-destructive": !!hotkeyError() }}
        captureKeys={recording() ? "all" : "none"}
        onFocus={() => {
          recording.set(true);
          hotkeyError.set("");
          setShotHotkeyPaused(true);
        }}
        onBlur={() => {
          recording.set(false);
          setShotHotkeyPaused(false);
        }}
        onKeyDown={(e) => {
          if (!recording() || e.repeat) return;
          const plain = !e.modifiers.control && !e.modifiers.alt && !e.modifiers.shift && !e.modifiers.platform;
          if (plain && e.key === "Escape") return finish();
          if (plain && (e.key === "Backspace" || e.key === "Delete")) {
            props.onChange("none");
            return finish();
          }
          const r = hotkeyFromKey(e);
          if (!r) return; // 只按了修饰键：等下一个键
          if ("error" in r) return hotkeyError.set(r.error);
          hotkeyError.set("");
          props.onChange(r.hotkey);
          finish();
        }}
      >
        <Text class={recording() ? "text-sm text-muted-foreground" : "text-sm text-foreground"}>
          {recording() ? "按下快捷键…" : formatHotkey(props.value)}
        </Text>
      </View>
      {props.value !== "none" ? (
        <IconButton size="sm" icon="x" tone="muted" label="不使用快捷键" onPress={() => props.onChange("none")} />
      ) : null}
    </View>
  );
}
const OCR_OPTIONS = [
  { value: "local", label: "本地模型" },
  { value: "ai", label: "AI 识图" },
];
const WIDTH_OPTIONS = [
  { value: "narrow", label: "窄" },
  { value: "normal", label: "标准" },
  { value: "wide", label: "宽" },
];

function GeneralSection() {
  return (
    <View class="gap-6">
      <Group title="外观">
        <Row label="主题">
          <Segmented
            testID="theme-select"
            accessibilityLabel="主题"
            options={THEME_OPTIONS}
            value={settings().theme}
            onChange={(v) => updateSettings((s) => ({ ...s, theme: v as typeof s.theme }))}
          />
        </Row>
      </Group>

      <Group title="取词">
        <Row label="取词按键" description="选中文字后长按这个键查词；短按仍是按键原来的功能。">
          <Select
            testID="mouse-button-select"
            accessibilityLabel="取词按键"
            class="w-32"
            options={BUTTON_OPTIONS}
            value={settings().mouseButton}
            onChange={(v) => updateSettings((s) => ({ ...s, mouseButton: v as MouseButtonName }))}
          />
        </Row>
        <Row stacked label="长按时长" description="按住超过这个时间才取词（100–2000 毫秒）；按住时移动鼠标、或前台是全屏程序时不取词。">
          <View class="flex-row items-center gap-3">
            <Slider
              testID="delay-slider"
              accessibilityLabel="长按时长"
              class="flex-1"
              value={settings().longPressDelay}
              min={100}
              max={2000}
              step={50}
              onChange={(v) => updateSettings((s) => ({ ...s, longPressDelay: v }))}
            />
            <Text class="w-16 text-right text-sm text-foreground font-mono tabular-nums">{settings().longPressDelay} ms</Text>
          </View>
        </Row>
      </Group>

      <Group
        title="截图"
        footer="按快捷键冻结屏幕后框选：鼠标下的窗口和控件会自动高亮（Tab 切换），单击选中，拖动自己画框。选好后可以标注、翻译、识别文字、贴到屏幕上、保存或复制；右键或 Esc 取消。"
      >
        <Row
          label="截图快捷键"
          error={hotkeyError() || (shotHotkeyOk() === false ? "这个快捷键被别的程序占用了，请换一个" : "")}
          description="点一下快捷键框，再按下想用的组合键；Backspace 不使用，Esc 取消。托盘菜单里的「截图」也可以开始截图。"
        >
          <HotkeyRecorder
            value={settings().shot.hotkey}
            onChange={(v) => updateSettings((s) => ({ ...s, shot: { ...s.shot, hotkey: v } }))}
          />
        </Row>
        <Row
          stacked
          label="识别文字"
          description={
            settings().shot.ocr === "local"
              ? "用内置的 PP-OCRv5 模型识别中英日文字，离线、不上传截图。"
              : "把截图发给「模型配置」里的模型识别，需要模型支持识图；准确些，但慢一点，截图会上传。"
          }
        >
          <Segmented
            testID="shot-ocr"
            accessibilityLabel="识别文字的方式"
            options={OCR_OPTIONS}
            value={settings().shot.ocr}
            onChange={(v) => updateSettings((s) => ({ ...s, shot: { ...s.shot, ocr: v as OcrEngine } }))}
          />
        </Row>
      </Group>

      <Group title="查词弹框" footer="点弹框右上角的图钉可以固定弹框，点击弹框外也不会关闭。">
        <Row label="字号">
          <Segmented
            testID="popup-font"
            accessibilityLabel="弹框字号"
            options={FONT_OPTIONS}
            value={settings().popupFontSize}
            onChange={(v) => updateSettings((s) => ({ ...s, popupFontSize: v as typeof s.popupFontSize }))}
          />
        </Row>
        <Row label="最大宽度" description="弹框随内容收放，这是它最宽能到多少；长段落的弹框比单词的宽一些">
          <Segmented
            testID="popup-width"
            accessibilityLabel="弹框宽度"
            options={WIDTH_OPTIONS}
            value={settings().popupWidth}
            onChange={(v) => updateSettings((s) => ({ ...s, popupWidth: v as typeof s.popupWidth }))}
          />
        </Row>
      </Group>

      <Group title="复习与启动">
        <SwitchRow
          testID="review-reminder"
          label="复习提醒"
          checked={settings().reviewReminder}
          onChange={(v) => updateSettings((s) => ({ ...s, reviewReminder: v }))}
          description="有单词需要复习时发通知提醒，每天最多 2 次。也可以随时从托盘菜单或主窗口开始复习。"
        />
        <SwitchRow
          testID="launch-at-login"
          label="开机启动"
          checked={launchAtLogin()}
          onChange={(v) => setLaunchAtLogin(v)}
          description="登录 Windows 后自动在托盘中运行。"
        />
      </Group>
    </View>
  );
}

/** 分组里的开关行：标签与说明在左，开关在右（iOS 设置的开关行） */
function SwitchRow(props: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void; testID?: string }) {
  return (
    <Row label={props.label} description={props.description}>
      <Switch testID={props.testID} accessibilityLabel={props.label} checked={props.checked} onChange={props.onChange} />
    </Row>
  );
}

function AiConfig() {
  const ai = () => settings().ai;
  const setAi = (patch: Partial<ReturnType<typeof ai>>) => updateSettings((s) => ({ ...s, ai: { ...s.ai, ...patch } }));
  // 数字与 JSON 用草稿：输入过程中的中间状态不写回设置
  const maxTokensDraft = signal(String(settings().ai.maxTokens));
  const maxTokensError = () => {
    const n = Number(maxTokensDraft());
    return Number.isInteger(n) && n >= 100 && n <= 64000 ? "" : "请输入 100 到 64000 之间的整数";
  };
  const extraDraft = signal(settings().ai.extraParams);
  const extraError = () => (parseExtraParams(extraDraft()) ? "" : "格式不对，请检查括号和引号（需要是 JSON 对象）");
  return (
    <View class="gap-6">
      <Group title="接口" footer="填写 OpenAI 兼容接口（如 https://api.moonshot.cn/v1），程序请求「地址/chat/completions」。留空则不使用 AI。">
        <Row stacked label="接口地址">
          <TextField
            testID="endpoint-input"
            mono
            value={ai().endpoint}
            onChange={(v) => setAi({ endpoint: v })}
            placeholder="https://api.example.com/v1"
          />
        </Row>
        <Row stacked label="API Key">
          <TextField testID="apikey-input" mono secret value={ai().apiKey} onChange={(v) => setAi({ apiKey: v })} placeholder="sk-…" />
        </Row>
        <Row stacked label="模型">
          <TextField testID="model-input" mono value={ai().model} onChange={(v) => setAi({ model: v })} placeholder="kimi-latest-8k" />
        </Row>
        <Row
          label="最大 Token"
          error={maxTokensError()}
          description="回答的长度上限，思考型模型的思考过程也算在内，建议不低于 2000。"
        >
          <TextField
            testID="max-tokens-input"
            class="w-28"
            mono
            invalid={!!maxTokensError()}
            value={maxTokensDraft()}
            onChange={(v) => {
              maxTokensDraft.set(v);
              if (!maxTokensError()) setAi({ maxTokens: Number(v) });
            }}
          />
        </Row>
      </Group>
      <Group
        title="单词提示词"
        footer="查单个单词（含中文词语）时用。查询的文字作为用户消息发送；提示词里可插入：{word} 查询的内容，{context} 所在句子，{title} 窗口标题。"
        trailing={
          <Button
            size="sm"
            variant="ghost"
            icon="rotateCcw"
            label="恢复默认"
            disabled={ai().prompt === DEFAULT_AI_PROMPT}
            onPress={() => setAi({ prompt: DEFAULT_AI_PROMPT })}
          />
        }
      >
        <Row stacked>
          <TextArea testID="prompt-input" value={ai().prompt} onChange={(v) => setAi({ prompt: v })} minLines={6} maxLines={18} />
        </Row>
      </Group>
      <Group
        title="句子提示词"
        footer="翻译短语、句子和段落时用，可插入的内容同上。"
        trailing={
          <Button
            size="sm"
            variant="ghost"
            icon="rotateCcw"
            label="恢复默认"
            disabled={ai().sentencePrompt === DEFAULT_SENTENCE_PROMPT}
            onPress={() => setAi({ sentencePrompt: DEFAULT_SENTENCE_PROMPT })}
          />
        }
      >
        <Row stacked>
          <TextArea
            testID="sentence-prompt-input"
            value={ai().sentencePrompt}
            onChange={(v) => setAi({ sentencePrompt: v })}
            minLines={6}
            maxLines={18}
          />
        </Row>
      </Group>
      <Group title="额外参数" footer="高级选项，一般不用填。JSON 对象，原样合并到请求中；灰色示例可以关闭模型思考，让回答更快。">
        <Row stacked>
          <TextArea
            testID="extra-params-input"
            mono
            invalid={!!extraError()}
            value={extraDraft()}
            placeholder={EXTRA_PLACEHOLDER}
            minLines={2}
            maxLines={8}
            onChange={(v) => {
              extraDraft.set(v);
              if (!extraError()) setAi({ extraParams: v });
            }}
          />
          <If when={extraError()}>
            <Text class="text-xs text-destructive">{extraError()}</Text>
          </If>
        </Row>
      </Group>
    </View>
  );
}

const EXTRA_PLACEHOLDER = JSON.stringify({ thinking: { type: "disabled" } });

function UsageRow(props: { label: string; u: TokenUsage; strong?: boolean }) {
  const n = (v: number) => v.toLocaleString("zh-CN");
  const cell = () => `w-20 text-right text-xs font-mono ${props.strong ? "text-foreground" : "text-muted-foreground"}`;
  return (
    <View class="h-8 flex-row items-center border-b border-border px-2">
      <Text class={`flex-1 text-xs text-foreground ${props.strong ? "font-medium" : ""}`}>{props.label}</Text>
      <Text class={cell()}>{n(props.u.requests)}</Text>
      <Text class={cell()}>{n(props.u.prompt)}</Text>
      <Text class={cell()}>{n(props.u.completion)}</Text>
      <Text class={cell()}>{n(props.u.prompt + props.u.completion)}</Text>
    </View>
  );
}

function purposeSummary(byPurpose: Record<AiPurpose, TokenUsage>): string {
  return (["lookup", "examples", "ocr"] as const)
    .filter((p) => byPurpose[p].requests)
    .map((p) => {
      const u = byPurpose[p];
      return `${PURPOSE_LABEL[p]} ${u.requests.toLocaleString("zh-CN")} 次，${(u.prompt + u.completion).toLocaleString("zh-CN")} Token`;
    })
    .join("；");
}

function AiUsage(props: { toast: (text: string) => void }) {
  const summary = () => usageSummary();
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
            <Text class="w-20 text-right text-xs text-muted-foreground">调用次数</Text>
            <Text class="w-20 text-right text-xs text-muted-foreground">输入 Token</Text>
            <Text class="w-20 text-right text-xs text-muted-foreground">输出 Token</Text>
            <Text class="w-20 text-right text-xs text-muted-foreground">合计</Text>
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

function AiSection(props: { toast: (text: string) => void }) {
  const view = signal<"config" | "usage">("config");
  return (
    <View class="gap-5">
      <SectionTitle
        level="page"
        title="模型配置"
        trailing={
          <Segmented
            size="sm"
            testID="ai-view"
            accessibilityLabel="模型配置视图"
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
        <AiConfig />
      </If>
    </View>
  );
}

const PROVIDER_INFO: Record<ProviderKey, string> = {
  youdao: "有道翻译；音标来自有道词典，可展开填写智云 appKey/secret 使用官方接口",
  baidu: "百度翻译开放平台，需要填写 APP ID 和密钥",
  ai: "OpenAI 兼容的大模型，句子翻译与整句解释；始终开启，接口在「模型配置」里填写",
};

function providerNote(id: ProviderKey): string {
  if (id === "baidu" && !(settings().baidu.appId && settings().baidu.secretKey)) return "未配置：点击展开填写 APP ID 与密钥";
  if (id === "ai" && !settings().ai.endpoint.trim()) return "未配置，到「模型配置」中填写";
  return "";
}

function ProvidersSection() {
  const enabled = (id: ProviderKey) => !settings().disabledProviders.includes(id);
  // 只有需要配置的源才显示抽屉（百度和有道）；一次只展开一个
  const configurable = (id: ProviderKey) => id === "baidu" || id === "youdao";
  const drawer = signal<ProviderKey | null>(null);
  const toggleDrawer = (id: ProviderKey) => drawer.set(drawer() === id ? null : id);
  return (
    <View class="gap-5">
      <SectionTitle
        level="page"
        title="翻译源"
        trailing={
          <Button
            size="sm"
            variant="ghost"
            icon="rotateCcw"
            label="全部启用"
            disabled={settings().disabledProviders.length === 0}
            onPress={() => updateSettings((s) => ({ ...s, disabledProviders: [] }))}
          />
        }
      />
      <Group
        title="查词来源"
        footer="获取规则：20 个词以内、500 个字符以内的文本随机选一个普通源（有道或百度）翻译，并同时用 AI；超过这个范围只调用 AI。查词弹框只显示选中的那个普通源和一个 AI，音标、例句与词性义项总来自有道词典；句子和大段文本只显示译文。"
      >
        <Each of={PROVIDER_IDS.filter((id) => id !== "ai")}>
          {(id, index) => (
            <View class="ms-3" classList={{ "border-t border-border": index() > 0 }}>
              <View testID={`provider-row-${id()}`} class="min-h-12 flex-row items-center gap-2 py-2 pe-3">
                <View
                  role="button"
                  focusable
                  testID={configurable(id()) ? `provider-config-${id()}` : undefined}
                  accessibilityLabel={configurable(id()) ? `配置「${providerLabel(id())}」` : providerLabel(id())}
                  onPress={configurable(id()) ? () => toggleDrawer(id()) : undefined}
                  class="flex-1 gap-0.5"
                >
                  <View class="flex-row items-center gap-1">
                    <Text class="text-sm text-foreground" classList={{ "text-muted-foreground": !enabled(id()) }}>
                      {providerLabel(id())}
                    </Text>
                    <If when={configurable(id())}>
                      <View style={{ transform: [{ rotate: drawer() === id() ? "180deg" : "0deg" }] }}>
                        <Icon name="chevronDown" size="sm" tone="muted" />
                      </View>
                    </If>
                  </View>
                  <Text class="text-xs text-muted-foreground">{providerNote(id()) || PROVIDER_INFO[id()]}</Text>
                </View>
                <Switch
                  testID={`provider-${id()}`}
                  accessibilityLabel={`启用「${providerLabel(id())}」`}
                  checked={enabled(id())}
                  onChange={(v) => setProviderEnabled(id(), v)}
                />
              </View>
              <If when={configurable(id()) && drawer() === id()}>
                <If when={id() === "baidu"} else={<YoudaoFields />}>
                  <BaiduFields />
                </If>
              </If>
            </View>
          )}
        </Each>
      </Group>
    </View>
  );
}

function BaiduFields() {
  const baidu = () => settings().baidu;
  const setBaidu = (patch: Partial<ReturnType<typeof baidu>>) =>
    updateSettings((s) => ({ ...s, baidu: { ...s.baidu, ...patch } }));
  return (
    <View testID="baidu-fields" class="gap-3 pe-3 pb-3">
      <Text class="text-xs text-muted-foreground">
        在百度翻译开放平台（fanyi-api.baidu.com）申请通用翻译 API 后填写。不填则不显示百度翻译结果。
      </Text>
      <Field label="APP ID">
        <TextField testID="baidu-appid" mono value={baidu().appId} onChange={(v) => setBaidu({ appId: v })} placeholder="2015063000000001" />
      </Field>
      <Field label="密钥">
        <TextField testID="baidu-secret" mono secret value={baidu().secretKey} onChange={(v) => setBaidu({ secretKey: v })} />
      </Field>
    </View>
  );
}

function YoudaoFields() {
  const youdao = () => settings().youdao;
  const setYoudao = (patch: Partial<ReturnType<typeof youdao>>) =>
    updateSettings((s) => ({ ...s, youdao: { ...s.youdao, ...patch } }));
  return (
    <View testID="youdao-fields" class="gap-3 pe-3 pb-3">
      <Text class="text-xs text-muted-foreground">
        可选：在「有道智云」（ai.youdao.com）创建应用后填写，走官方文本翻译接口并返回音标。不填也能用免 key 的有道翻译和免费词典音标。
      </Text>
      <Field label="appKey">
        <TextField testID="youdao-appkey" mono value={youdao().appKey} onChange={(v) => setYoudao({ appKey: v })} />
      </Field>
      <Field label="appSecret">
        <TextField testID="youdao-appsecret" mono secret value={youdao().appSecret} onChange={(v) => setYoudao({ appSecret: v })} />
      </Field>
    </View>
  );
}

function syncStatusText(s: SyncStatus): string {
  switch (s.state) {
    case "off":
      return "未开启：填写仓库和 Token 后自动同步。";
    case "syncing":
      return "正在同步…";
    case "ok":
      return `上次同步：${formatTime(s.at)} · ${s.stars} 个收藏${s.uploaded ? "（已上传本机改动）" : "（已是最新）"}`;
    case "error":
      return `同步失败（${formatTime(s.at)}）：${s.message}`;
  }
}

function SyncSection() {
  const sync = () => settings().sync;
  const setSync = (patch: Partial<ReturnType<typeof sync>>) => updateSettings((s) => ({ ...s, sync: { ...s.sync, ...patch } }));
  const testing = signal(false);
  const testResult = signal<{ ok: boolean; text: string } | null>(null);
  const test = () => {
    testing.set(true);
    testResult.set(null);
    testSyncTarget()
      .then((name) => testResult.set({ ok: true, text: `可以同步到私有仓库 ${name}` }))
      .catch((e: unknown) => testResult.set({ ok: false, text: String((e as Error)?.message ?? e) }))
      .finally(() => testing.set(false));
  };
  return (
    <View class="gap-5">
      <SectionTitle level="page" title="收藏同步" />
      <Group footer="用你自己的 GitHub 私有仓库同步收藏、查词记录和复习进度：在每台电脑上填同一个仓库和 Token 即可。数据保存在仓库的 quick-translator/library.json 中。">
        <Row stacked label="私有仓库" description="格式：用户名/仓库名，例如 alice/vocab。必须是私有仓库。">
          <TextField testID="sync-repo" mono value={sync().repo} onChange={(v) => setSync({ repo: v })} placeholder="用户名/仓库名" />
        </Row>
        <Row
          stacked
          label="Token"
          description="在 GitHub「Settings → Developer settings → Fine-grained tokens」创建，只选这个仓库，权限 Contents 设为 Read and write。Token 只保存在本机设置文件中，不会被同步。"
        >
          <TextField testID="sync-token" mono secret value={sync().token} onChange={(v) => setSync({ token: v })} placeholder="github_pat_…" />
        </Row>
        <Row label="分支" description="留空使用仓库的默认分支。">
          <TextField testID="sync-branch" mono value={sync().branch} onChange={(v) => setSync({ branch: v })} placeholder="main" class="w-40" />
        </Row>
        <SwitchRow
          testID="sync-auto"
          label="自动同步"
          description="启动时、收藏或查词记录变化后、以及每 10 分钟同步一次。"
          checked={sync().auto}
          onChange={(v) => setSync({ auto: v })}
        />
      </Group>
      <View class="flex-row flex-wrap items-center gap-2">
        <Button testID="sync-test" size="sm" icon="check" label="测试连接" loading={testing()} disabled={testing() || !syncConfigured()} onPress={test} />
        <Button
          testID="sync-now"
          size="sm"
          variant="primary"
          icon="refresh"
          label="立即同步"
          loading={syncStatus().state === "syncing"}
          disabled={syncStatus().state === "syncing" || !syncConfigured()}
          onPress={() => void syncNow()}
        />
      </View>
      <If when={testResult()}>
        {(r) => <Text class={`text-xs ${r().ok ? "text-success" : "text-destructive"}`}>{r().text}</Text>}
      </If>
      <Text testID="sync-status" class={`text-xs ${syncStatus().state === "error" ? "text-destructive" : "text-muted-foreground"}`}>
        {syncStatusText(syncStatus())}
      </Text>
    </View>
  );
}

/** 检查更新的结果与操作：不弹窗，检查 / 下载进度 / 安装都在「检查更新」按钮下面完成 */
function UpdateStatusLine() {
  const line = (): { text: string; tone: "muted" | "success" | "destructive" | "primary" } | null => {
    const s = updateState();
    switch (s.phase) {
      case "checking":
        return { text: "正在检查更新…", tone: "muted" };
      case "upToDate":
        return { text: `已是最新版本（${formatTime(s.at)} 检查）`, tone: "success" };
      case "error":
        return { text: `${s.update ? "更新失败" : "检查更新失败"}：${s.message}`, tone: "destructive" };
      case "available":
        return { text: `发现新版本 ${s.update.version}`, tone: "primary" };
      case "downloading":
        return { text: `正在下载新版本 ${s.update.version}…`, tone: "primary" };
      case "ready":
        return { text: s.onQuit ? `新版本 ${s.update.version} 将在退出时安装` : `新版本 ${s.update.version} 已下载`, tone: "primary" };
      default:
        return null;
    }
  };
  const TONE = { muted: "text-muted-foreground", success: "text-success", destructive: "text-destructive", primary: "text-highlight" };
  const percent = () => {
    const p = updateProgress();
    return p.total ? Math.min(100, Math.round((p.received / p.total) * 100)) : null;
  };
  const size = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  const readyOnQuit = () => {
    const s = updateState();
    return s.phase === "ready" && s.onQuit;
  };
  const retryable = () => {
    const s = updateState();
    return s.phase === "error" && !!s.update;
  };
  return (
    <View class="gap-2">
      <If when={line()}>
        {(l) => (
          <Text testID="update-status" class={`text-xs ${TONE[l().tone]}`}>
            {l().text}
          </Text>
        )}
      </If>
      <If when={updateState().phase === "downloading"}>
        <View class="gap-1.5">
          <ProgressBar value={percent() ?? 0} label="更新下载进度" />
          <Text testID="update-progress" class="text-xs text-muted-foreground">
            {percent() === null
              ? `${size(updateProgress().received)} 已下载`
              : `${percent()}% · ${size(updateProgress().received)} / ${size(updateProgress().total ?? 0)}`}
          </Text>
        </View>
      </If>
      <If when={updateState().phase === "available"}>
        <View class="flex-row items-center gap-2">
          <Button size="sm" variant="primary" icon="download" label="下载" onPress={() => void download()} />
          <Button size="sm" variant="ghost" label="跳过此版本" onPress={() => void skipVersion()} />
        </View>
      </If>
      <If when={updateState().phase === "ready"}>
        <View class="flex-row items-center gap-2">
          <Button testID="install-update" size="sm" variant="primary" icon="download" label="安装" onPress={() => void installNow()} />
          <If when={!readyOnQuit()}>
            <Button size="sm" variant="ghost" label="退出时安装" onPress={() => void installLater()} />
          </If>
        </View>
      </If>
      <If when={retryable()}>
        <View class="flex-row items-center gap-2">
          <Button size="sm" variant="primary" icon="download" label="重试下载" onPress={() => void download()} />
        </View>
      </If>
    </View>
  );
}

function AboutSection() {
  return (
    <View class="gap-5">
      <SectionTitle level="page" title="关于" />
      <Group
        title="软件更新"
        footer="启动后和每 6 小时自动检查新版本（GitHub Releases），有更新时提示，可以立即安装并重启，或退出时安装。设置和收藏都会保留。"
      >
        <Row stacked label="版本">
        <View class="flex-row items-center gap-3">
          <Text class="text-sm text-foreground font-mono">{appInfo().version ?? "开发版"}</Text>
          <Button
            testID="check-update"
            size="sm"
            icon="refresh"
            label={updateState().phase === "downloading" ? "下载中" : "检查更新"}
            loading={updateState().phase === "checking"}
            disabled={updateState().phase === "checking" || updateState().phase === "downloading"}
            onPress={checkForUpdatesNow}
          />
          <Button
            size="sm"
            variant="ghost"
            icon="externalLink"
            label="发布页"
            onPress={() => void openUrl("https://github.com/bcdws/QuickTranslator.NSH/releases").catch(() => {})}
          />
        </View>
        <UpdateStatusLine />
        </Row>
        <SwitchRow
          testID="about-auto-update"
          label="自动下载更新，退出时安装"
          checked={settings().autoUpdate}
          onChange={(v) => updateSettings((s) => ({ ...s, autoUpdate: v }))}
        />
      </Group>
      <Group title="数据">
        <Row stacked label="数据目录" description="设置、收藏、查词记录、AI 用量统计和导出的文件都保存在这里。">
          <View class="flex-row items-center gap-2">
            <Text class="flex-1 text-xs text-foreground font-mono" style={{ numberOfLines: 2 }}>
              {dataDir()}
            </Text>
            <Button size="sm" icon="folderOpen" label="打开" disabled={!dataDir()} onPress={() => openFolder(dataDir())} />
          </View>
        </Row>
        <SwitchRow
          testID="debug-log"
          label="记录调试日志"
          checked={settings().debugLog}
          onChange={(v) => updateSettings((s) => ({ ...s, debugLog: v }))}
          description="记录取词、弹框、查询和 AI 请求的过程，遇到问题时打开，复现一次后把日志发给开发者。不记录密钥，查询的文字只记长度；保留 7 天。"
        />
        <If when={settings().debugLog}>
          <Row label="日志文件" description="每天一个文件：logs/debug-日期.log">
            <Button
              testID="open-log-folder"
              size="sm"
              icon="folderOpen"
              label="打开日志文件夹"
              disabled={!dataDir()}
              onPress={() => openFolder(`${dataDir()}/logs`)}
            />
          </Row>
          <Row
            stacked
            label="本机日志服务"
            description={
              logServerUrl()
                ? "排查时直接请求这个地址读日志（只有本机能访问）：/log 当天日志，?tail=200 最后几行，?grep=cancel 筛选。"
                : "取词助手没在运行（暂停取词时会停）或端口都被占用，暂时不能通过本机地址读日志。"
            }
          >
            <If when={!!logServerUrl()}>
              <View selectable>
                <Text testID="log-server-url" class="text-xs text-foreground font-mono">
                  {`${logServerUrl()}/log`}
                </Text>
              </View>
            </If>
          </Row>
        </If>
      </Group>
      <Text class="text-xs text-muted-foreground">
        Quick Translator：选中文字长按鼠标键即可查词翻译。设置与数据保存在本机的应用数据目录中。
      </Text>
    </View>
  );
}

export function SettingsPage() {
  const section = currentSettingsSection;
  const toaster = createToaster();
  const content = createMotion();
  effect(() => {
    section();
    void content.play(motion.labelIn);
  });

  return (
    <View class="flex-1 flex-row bg-background">
      <View class="w-44 gap-1 p-2">
        <SideTabs
          accessibilityLabel="设置分区"
          options={SECTIONS}
          value={section()}
          onChange={(v) => setSettingsSection(v as Section)}
        />
      </View>
      <Scroll class="flex-1" testID="settings-scroll">
        <View class="gap-6 p-5" style={content.style}>
          <If when={section() === "general"}>
            <GeneralSection />
          </If>
          <If when={section() === "ai"}>
            <AiSection toast={(text) => toaster.show({ icon: "check", text })} />
          </If>
          <If when={section() === "providers"}>
            <ProvidersSection />
          </If>
          <If when={section() === "sync"}>
            <SyncSection />
          </If>
          <If when={section() === "about"}>
            <AboutSection />
          </If>
          <If when={saveError()}>
            <Text class="text-xs text-destructive">{saveError()}</Text>
          </If>
        </View>
      </Scroll>
      <toaster.Host />
    </View>
  );
}
