// 设置窗口：左侧导航（常规 / 模型配置 / 关于），右侧内容淡入。改动即时生效并自动保存。
// 动效：导航选中底滑动（SideTabs, base, ease-in-out）；切换分区时内容上浮 4pt 淡入（labelIn）。
import { createMotion, effect, signal, Scroll, Text, View, appInfo } from "nsh";
import { Button, Field, SectionTitle, Segmented, Select, SideTabs, Slider, Switch, TextArea, TextField, motion } from "../ui";
import { THEME_OPTIONS } from "../theme";
import { DEFAULT_AI_PROMPT, saveError, settings, updateSettings, type MouseButtonName } from "../settings";

const BUTTON_OPTIONS: { value: MouseButtonName; label: string }[] = [
  { value: "left", label: "左键" },
  { value: "right", label: "右键" },
  { value: "middle", label: "中键" },
  { value: "x1", label: "侧键 1" },
  { value: "x2", label: "侧键 2" },
];

type Section = "general" | "ai" | "baidu" | "about";

const SECTIONS: { value: Section; label: string; icon: "settings" | "sparkles" | "languages" | "info" }[] = [
  { value: "general", label: "常规", icon: "settings" },
  { value: "ai", label: "模型配置", icon: "sparkles" },
  { value: "baidu", label: "百度翻译", icon: "languages" },
  { value: "about", label: "关于", icon: "info" },
];

function GeneralSection() {
  return (
    <View class="gap-5">
      <SectionTitle title="外观" />
      <Field label="主题">
        <Segmented
          testID="theme-select"
          accessibilityLabel="主题"
          options={THEME_OPTIONS}
          value={settings().theme}
          onChange={(v) => updateSettings((s) => ({ ...s, theme: v as typeof s.theme }))}
        />
      </Field>
      <SectionTitle title="取词" />
      <Field label="取词按键" description="选中文字后长按这个键查词；短按仍是按键原来的功能。">
        <Select
          testID="mouse-button-select"
          accessibilityLabel="取词按键"
          class="w-40"
          options={BUTTON_OPTIONS}
          value={settings().mouseButton}
          onChange={(v) => updateSettings((s) => ({ ...s, mouseButton: v as MouseButtonName }))}
        />
      </Field>
      <Field label="长按时长" description="按住超过这个时间才取词（100–2000 毫秒）。">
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
          <Text class="w-16 text-right text-sm text-foreground font-mono">{settings().longPressDelay} ms</Text>
        </View>
      </Field>
      <SectionTitle title="复习" />
      <Switch
        testID="review-reminder"
        label="复习提醒"
        checked={settings().reviewReminder}
        onChange={(v) => updateSettings((s) => ({ ...s, reviewReminder: v }))}
      />
      <Text class="-mt-3 text-xs text-muted-foreground">有单词需要复习时发通知提醒，每天最多 2 次。也可以随时从托盘菜单或主窗口开始复习。</Text>
    </View>
  );
}

function AiSection() {
  const ai = () => settings().ai;
  const setAi = (patch: Partial<ReturnType<typeof ai>>) => updateSettings((s) => ({ ...s, ai: { ...s.ai, ...patch } }));
  return (
    <View class="gap-5">
      <SectionTitle title="模型配置" />
      <Text class="text-xs text-muted-foreground">
        填写 OpenAI 兼容接口（如 https://api.moonshot.cn/v1），程序请求「地址/chat/completions」。留空则不使用 AI。
      </Text>
      <Field label="接口地址">
        <TextField
          testID="endpoint-input"
          mono
          value={ai().endpoint}
          onChange={(v) => setAi({ endpoint: v })}
          placeholder="https://api.example.com/v1"
        />
      </Field>
      <Field label="API Key">
        <TextField testID="apikey-input" mono secret value={ai().apiKey} onChange={(v) => setAi({ apiKey: v })} placeholder="sk-…" />
      </Field>
      <Field label="模型">
        <TextField testID="model-input" mono value={ai().model} onChange={(v) => setAi({ model: v })} placeholder="kimi-latest-8k" />
      </Field>
      <Field
        label="提示词"
        description="可插入：{word} 查询的内容，{context} 所在句子，{app} 程序，{title} 窗口标题。"
        action={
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
        <TextArea testID="prompt-input" value={ai().prompt} onChange={(v) => setAi({ prompt: v })} minLines={6} maxLines={18} />
      </Field>
    </View>
  );
}

function BaiduSection() {
  const baidu = () => settings().baidu;
  const setBaidu = (patch: Partial<ReturnType<typeof baidu>>) =>
    updateSettings((s) => ({ ...s, baidu: { ...s.baidu, ...patch } }));
  return (
    <View class="gap-5">
      <SectionTitle title="百度翻译" />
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

function AboutSection() {
  return (
    <View class="gap-5">
      <SectionTitle title="关于" />
      <Field label="版本">
        <Text class="text-sm text-foreground font-mono">{appInfo().version ?? "开发版"}</Text>
      </Field>
      <Text class="text-xs text-muted-foreground">
        Quick Translator：选中文字长按鼠标键即可查词翻译。设置与数据保存在本机的应用数据目录中。
      </Text>
    </View>
  );
}

export function SettingsPage() {
  const section = signal<Section>("general");
  const content = createMotion();
  effect(() => {
    section();
    void content.play(motion.labelIn);
  });

  return (
    <View class="flex-1 flex-row bg-background">
      <View class="w-40 gap-1 border-r border-border p-2">
        <SideTabs
          accessibilityLabel="设置分区"
          options={SECTIONS}
          value={section()}
          onChange={(v) => section.set(v as Section)}
        />
      </View>
      <Scroll class="flex-1">
        <View class="gap-4 p-5" style={content.style}>
          <If when={section() === "general"}>
            <GeneralSection />
          </If>
          <If when={section() === "ai"}>
            <AiSection />
          </If>
          <If when={section() === "baidu"}>
            <BaiduSection />
          </If>
          <If when={section() === "about"}>
            <AboutSection />
          </If>
          <If when={saveError()}>
            <Text class="text-xs text-destructive">保存失败：{saveError()}</Text>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
