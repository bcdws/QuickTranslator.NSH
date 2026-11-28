// 设置窗口：取词触发键 + 长按延迟 + AI 接入（地址/key/模型/提示词）。
// 对应旧版 DC.Translator/Views/SettingsWindow（SettingsViewModel）：只保留本次范围内用到的配置。
// 交互：所有改动实时写入 settings signal（内存即时生效），「保存」才落盘 settings.json。
// API 依据：Input（nsh/base base.d.ts:6619 InputProps=CommonProps<InputStyle>+InputHostProps，
// InputStyle 只含文本样式——边框/内边距由外层 View 承担）；JSX 类型（nsh/types.d.ts:192）；
// token()（nsh/index.d.ts:615）；props 响应式代理惯例（同 ResultCard）。
import { signal, token } from "nsh";
import type { JSX } from "nsh";
import { View, Text, Scroll } from "nsh";
import { Input } from "nsh/base";
import { settings, saveSettings, DEFAULT_AI_PROMPT, type MouseButtonName } from "../settings";

const BUTTON_OPTIONS: { value: MouseButtonName; label: string }[] = [
  { value: "left", label: "左键" },
  { value: "right", label: "右键" },
  { value: "middle", label: "中键" },
  { value: "x1", label: "侧键 1" },
  { value: "x2", label: "侧键 2" },
];

// 长按延迟范围（旧版 ConfigService.cs:89-93）
const MIN_DELAY = 100;
const MAX_DELAY = 2000;

const labelStyle = { color: token("muted"), fontSize: 12 } as const;
const inputStyle = { color: token("fg"), fontSize: 13 } as const;
// Input 本体不带边框：包一层带边框的 View（ViewStyle 有 borderWidth/borderRadius，types.d.ts:347）
const inputBoxStyle = {
  borderWidth: 1,
  borderColor: token("border"),
  borderRadius: 8,
  paddingTop: 6,
  paddingBottom: 6,
  paddingLeft: 10,
  paddingRight: 10,
} as const;

// 一段设置的分组卡片：标题 + 内容（分组让页面层次更清晰，对齐旧版设置的分组布局）
function Section(props: { title: string; children: JSX.Element }) {
  return (
    <View
      style={{
        gap: 10,
        backgroundColor: token("card"),
        borderWidth: 1,
        borderColor: token("border"),
        borderRadius: 10,
        paddingTop: 12,
        paddingBottom: 14,
        paddingLeft: 14,
        paddingRight: 14,
      }}
    >
      <Text style={{ color: token("fg"), fontSize: 14, fontWeight: "bold" }}>{props.title}</Text>
      {props.children}
    </View>
  );
}

function Field(props: { label: string; children: JSX.Element }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={labelStyle}>{props.label}</Text>
      {props.children}
    </View>
  );
}

export function SettingsWindow() {
  // 保存状态提示（signal 驱动，1.5s 后复位）
  const saved = signal(false);
  const saveError = signal("");
  // 提示词输入框的行数（onContentSizeChange 驱动，控制多行框高度自适应）
  const promptLines = signal(6);

  function save() {
    saveSettings(settings())
      .then(() => {
        saveError.set("");
        saved.set(true);
        setTimeout(() => saved.set(false), 1500);
      })
      .catch((e: unknown) => saveError.set(String((e as Error)?.message ?? e)));
  }

  function setDelay(text: string) {
    const n = parseInt(text, 10);
    if (!Number.isNaN(n)) {
      settings.update((s) => ({ ...s, longPressDelay: Math.min(MAX_DELAY, Math.max(MIN_DELAY, n)) }));
    }
  }

  return (
    <Scroll style={{ flex: 1, backgroundColor: token("bg") }}>
      <View style={{ padding: 16, gap: 14 }}>
        {/* —— 取词触发 —— */}
        <Section title="取词">
          <Field label="选中文本后，按住以下鼠标键取词（长按触发）">
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <Each of={BUTTON_OPTIONS} key={(opt) => opt.value}>
                {(opt) => (
                  <Text
                    onPress={() => settings.update((s) => ({ ...s, mouseButton: opt().value }))}
                    style={{
                      color: settings().mouseButton === opt().value ? token("accentFg") : token("fg"),
                      fontSize: 13,
                      borderWidth: 1,
                      borderColor: settings().mouseButton === opt().value ? token("accentFg") : token("border"),
                      borderRadius: 8,
                      paddingTop: 4,
                      paddingBottom: 4,
                      paddingLeft: 10,
                      paddingRight: 10,
                    }}
                  >
                    {opt().label}
                  </Text>
                )}
              </Each>
            </View>
          </Field>
          <Field label={`长按判定（毫秒，${MIN_DELAY}–${MAX_DELAY}）`}>
            <View style={inputBoxStyle}>
              <Input
                testID="delay-input"
                value={String(settings().longPressDelay)}
                onChange={(e) => setDelay(e.value)}
                style={inputStyle}
              />
            </View>
          </Field>
        </Section>

        {/* —— AI 接入 —— */}
        <Section title="AI 翻译（可选，OpenAI 兼容接口）">
          <Text style={labelStyle}>
            填接口地址（如 https://api.moonshot.cn/v1），程序请求「地址/chat/completions」。留空则不启用 AI 源。
          </Text>
          <Field label="接口地址">
            <View style={inputBoxStyle}>
              <Input
                testID="endpoint-input"
                value={settings().ai.endpoint}
                onChange={(e) => settings.update((s) => ({ ...s, ai: { ...s.ai, endpoint: e.value } }))}
                placeholder="https://api.example.com/v1"
                style={inputStyle}
              />
            </View>
          </Field>
          <Field label="API Key">
            <View style={inputBoxStyle}>
              <Input
                testID="apikey-input"
                value={settings().ai.apiKey}
                onChange={(e) => settings.update((s) => ({ ...s, ai: { ...s.ai, apiKey: e.value } }))}
                placeholder="sk-…"
                masked
                style={inputStyle}
              />
            </View>
          </Field>
          <Field label="模型">
            <View style={inputBoxStyle}>
              <Input
                testID="model-input"
                value={settings().ai.model}
                onChange={(e) => settings.update((s) => ({ ...s, ai: { ...s.ai, model: e.value } }))}
                placeholder="kimi-latest-8k"
                style={inputStyle}
              />
            </View>
          </Field>
          <Field label="系统提示词（{word} {context} {app} {title} 占位符由程序填入）">
            {/* 多行输入随内容行数长高（onContentSizeChange：内容尺寸回调，InputHostProps），
                最小 6 行、最大 22 行——修复固定 120 高度下长提示词溢出遮挡问题 */}
            <View
              style={[
                inputBoxStyle,
                { height: Math.min(22, Math.max(6, promptLines())) * 18 + 12 },
              ]}
            >
              <Input
                testID="prompt-input"
                value={settings().ai.prompt}
                onChange={(e) => settings.update((s) => ({ ...s, ai: { ...s.ai, prompt: e.value } }))}
                onContentSizeChange={(e) => {
                  // e.size.height 是内容高度（px）；18 ≈ 13px 字号 + 行距，向上取整
                  promptLines.set(Math.ceil(e.size.height / 18));
                }}
                multiline
                style={inputStyle}
              />
            </View>
          </Field>
          <Text
            onPress={() => settings.update((s) => ({ ...s, ai: { ...s.ai, prompt: DEFAULT_AI_PROMPT } }))}
            style={{ color: token("accentFg"), fontSize: 12 }}
          >
            恢复默认提示词
          </Text>
        </Section>

        {/* —— 保存 —— */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text
            testID="save-button"
            onPress={save}
            style={{
              color: token("accentFg"),
              fontSize: 14,
              borderWidth: 1,
              borderColor: token("accentFg"),
              borderRadius: 8,
              paddingTop: 6,
              paddingBottom: 6,
              paddingLeft: 16,
              paddingRight: 16,
            }}
          >
            保存
          </Text>
          <If when={saved()}>
            <Text style={{ color: token("muted"), fontSize: 12 }}>已保存</Text>
          </If>
          <If when={saveError()}>
            <Text style={{ color: token("negative"), fontSize: 12 }}>保存失败（{saveError()}）</Text>
          </If>
        </View>
      </View>
    </Scroll>
  );
}
