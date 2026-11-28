// 设置窗口：取词触发键 + 长按延迟 + AI 接入（地址/key/模型/提示词）。
// 问题③④改造：nsh 组件（Select/Slider/Button）+ 玻璃拟态分组卡片。
// Select（base.d.ts:4748——app 给样式/trigger；onChange({value})）、
// Slider（:4910——value/onChange({value: number|[number,number]})）、
// Button（:2738——无样式 press target）。
// 交互：所有改动实时写入 settings signal（内存即时生效），「保存」才落盘 settings.json。
import { signal, token, type ViewStyle } from "nsh";
import type { JSX } from "nsh";
import { View, Text, Scroll } from "nsh";
import { Input, Select, Slider, Button } from "nsh/base";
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
// 输入框容器：玻璃质感（半透明底 + 模糊 + 高光描边）
// （blur 8 直接写：number token 在无头测试环境解析不到，见 ResultCard 注释）
const inputBoxStyle: ViewStyle = {
  backgroundColor: token("card"),
  backdropFilter: "blur(8px)",
  borderWidth: 1,
  borderColor: token("border"),
  borderRadius: 10,
  paddingTop: 6,
  paddingBottom: 6,
  paddingLeft: 10,
  paddingRight: 10,
};

// 一段设置的分组卡片（玻璃）：标题 + 内容
function Section(props: { title: string; children: JSX.Element }) {
  return (
    <View
      style={{
        gap: 10,
        backgroundColor: token("card"),
        backdropFilter: "blur(16px)",
        borderWidth: 1,
        borderColor: token("border"),
        borderRadius: 14,
        paddingTop: 12,
        paddingBottom: 14,
        paddingLeft: 14,
        paddingRight: 14,
        boxShadow: [{ x: 0, y: 6, blur: 24, spread: 0, color: token("shadowColor") }],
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

  // 主操作钮（保存）：实底玻璃钮
  const primaryBtn = token("accent");
  return (
    <Scroll style={{ flex: 1, backgroundColor: token("bg") }}>
      <View style={{ padding: 16, gap: 14 }}>
        {/* —— 取词触发 —— */}
        <Section title="取词">
          <Field label="选中文本后，按住以下鼠标键取词（长按触发）">
            {/* Select：键位下拉（问题③——换掉手绘按钮排） */}
            <Select
              testID="mouse-button-select"
              items={BUTTON_OPTIONS.map((o) => ({ value: o.value, title: o.label }))}
              value={settings().mouseButton}
              onChange={(e) => {
                if (e.value) settings.update((s) => ({ ...s, mouseButton: e.value as MouseButtonName }));
              }}
              trigger={
                <View style={inputBoxStyle}>
                  <Text style={{ color: token("fg"), fontSize: 13 }}>
                    {BUTTON_OPTIONS.find((o) => o.value === settings().mouseButton)?.label ?? "中键"}
                  </Text>
                </View>
              }
              itemStyle={{ padding: 6 }}
            />
          </Field>
          <Field label={`长按判定（毫秒，${MIN_DELAY}–${MAX_DELAY}）`}>
            {/* Slider：延迟滑条（问题③——比数字输入顺手） */}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Slider
                testID="delay-slider"
                value={settings().longPressDelay}
                min={MIN_DELAY}
                max={MAX_DELAY}
                step={50}
                onChange={(e) => settings.update((s) => ({ ...s, longPressDelay: e.value as number }))}
                trackStyle={{ height: 6, borderRadius: 3, backgroundColor: token("border") }}
                indicatorStyle={{ height: 6, borderRadius: 3, backgroundColor: primaryBtn }}
                style={{ flex: 1 }}
              />
              <Text style={{ color: token("fg"), fontSize: 13, width: 48, textAlign: "right" }}>
                {settings().longPressDelay}ms
              </Text>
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
          <Button
            onPress={() => settings.update((s) => ({ ...s, ai: { ...s.ai, prompt: DEFAULT_AI_PROMPT } }))}
            style={{ alignSelf: "flex-start", paddingTop: 2, paddingBottom: 2 }}
          >
            <Text style={{ color: token("accentFg"), fontSize: 12 }}>恢复默认提示词</Text>
          </Button>
        </Section>

        {/* —— 保存 —— */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Button
            testID="save-button"
            onPress={save}
            style={{
              backgroundColor: primaryBtn,
              borderRadius: 10,
              paddingTop: 6,
              paddingBottom: 6,
              paddingLeft: 18,
              paddingRight: 18,
              boxShadow: [{ x: 0, y: 4, blur: 14, spread: 0, color: token("shadowColor") }],
            }}
          >
            <Text style={{ color: "#ffffff", fontSize: 14, fontWeight: "600" }}>保存</Text>
          </Button>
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
