import { cleanup, signal, Text, View, type ViewRef } from "nsh";
import { currentWindow } from "nsh/desktop";
import { aiConfigured } from "../../ai";
import { MOUSE_BUTTON_LABEL, formatHotkey, hotkeyFromKey, settings, updateSettings, type MouseButtonName } from "../../settings";
import { shotHotkey } from "../../shotProc";
import { setSettingsSection } from "../../store/nav";
import { Button, Group, IconButton, Row, SectionTitle, Segmented, Select, Slider } from "../../ui";

const BUTTON_OPTIONS = (Object.keys(MOUSE_BUTTON_LABEL) as MouseButtonName[]).map((value) => ({ value, label: MOUSE_BUTTON_LABEL[value] }));
const OCR_OPTIONS = [
  { value: "local", label: "本地模型" },
  { value: "ai", label: "AI 识图" },
];

function HotkeyRow() {
  const recording = shotHotkey.recording;
  const checking = () => shotHotkey.request() !== 0;
  const message = signal("");
  const hotkey = () => settings().shot.hotkey;
  const error = () => message() || (!recording() && hotkey() !== "none" && shotHotkey.available() === false
    ? "当前快捷键无法注册，请换一个。"
    : "");
  let box: ViewRef | undefined;
  const begin = () => {
    if (recording()) return;
    box?.focus();
    message.set("");
    shotHotkey.begin();
  };
  const cancel = () => {
    if (!recording()) return;
    message.set("");
    shotHotkey.cancel();
  };
  const clear = () => {
    cancel();
    box?.blur();
    message.set("");
    updateSettings((s) => ({ ...s, shot: { ...s.shot, hotkey: "none" } }));
  };
  // 切换分区时节点可能直接卸载，收不到 onBlur。切到其他应用也要恢复原快捷键。
  cleanup(cancel);
  currentWindow()?.on("focusChange", ({ focused }) => {
    if (!focused) cancel();
  });
  return (
    <Row
      stacked
      label="截图快捷键"
      error={error()}
      description={recording() ? "按下组合键，Esc 取消，Backspace 清除。" : "点击或按 Enter 开始录制。也可以从托盘菜单截图。"}
    >
      <View class="flex-row items-center gap-2">
        <View
          ref={(r) => (box = r)}
          testID="shot-hotkey-input"
          role="button"
          accessibilityLabel={recording() ? "正在录制截图快捷键" : `更改截图快捷键，当前为${formatHotkey(hotkey())}`}
          focusable
          onPress={begin}
          class="h-8 min-w-40 flex-row items-center rounded-(--radius) bg-fill px-2.5 focus:ring-2 focus:ring-ring"
          classList={{ "inset-ring inset-ring-destructive": !!error() }}
          captureKeys={recording() ? "all" : ["enter", "space"]}
          onBlur={cancel}
          onKeyDown={(e) => {
            if (e.repeat) return;
            const plain = !e.modifiers.control && !e.modifiers.alt && !e.modifiers.shift && !e.modifiers.platform;
            if (!recording()) {
              if (plain && (e.key === "Enter" || e.key === "Return" || e.key === " ")) begin();
              return;
            }
            if ((plain && e.key === "Escape") || e.key === "Tab") {
              cancel();
              box?.blur();
              return;
            }
            if (checking()) return;
            if (plain && (e.key === "Backspace" || e.key === "Delete")) return clear();
            const result = hotkeyFromKey(e);
            if (!result) return;
            if ("error" in result) return message.set(result.error);
            message.set("");
            shotHotkey.register(result.hotkey, (reason) => {
              message.set(reason);
              box?.blur();
            });
          }}
        >
          <Text class={recording() ? "text-sm text-muted-foreground" : "text-sm text-foreground"}>
            {checking() ? "正在注册…" : recording() ? "按下快捷键…" : formatHotkey(hotkey())}
          </Text>
        </View>
        <If when={hotkey() !== "none"}>
          <IconButton size="sm" icon="x" tone="muted" testID="shot-hotkey-clear" label="不使用快捷键" onPress={clear} />
        </If>
      </View>
    </Row>
  );
}

export function CaptureSection() {
  const preview = signal<number | null>(null);
  const delay = () => preview() ?? settings().longPressDelay;
  const needsModel = signal(false);
  return (
    <View class="gap-5">
      <SectionTitle level="page" title="取词与截图" />
      <Group title="鼠标取词">
        <Row label="取词按键" description="选中文字后长按查词，短按保留原功能。">
          <Select
            testID="mouse-button-select"
            accessibilityLabel="取词按键"
            class="w-32"
            options={BUTTON_OPTIONS}
            value={settings().mouseButton}
            onChange={(v) => updateSettings((s) => ({ ...s, mouseButton: v as MouseButtonName }))}
          />
        </Row>
        <Row stacked label="长按时长" description="可调范围为 100–2000 毫秒。移动鼠标或使用全屏程序时不取词。">
          <View class="flex-row items-center gap-3">
            <Slider
              testID="delay-slider"
              accessibilityLabel="长按时长"
              class="flex-1"
              value={delay()}
              min={100}
              max={2000}
              step={50}
              onChange={(v) => preview.set(v)}
              onChangeEnd={(v) => {
                if (v !== settings().longPressDelay) updateSettings((s) => ({ ...s, longPressDelay: v }));
                preview.set(null);
              }}
            />
            <Text class="w-16 text-right text-sm text-foreground font-mono tabular-nums">{delay()} ms</Text>
          </View>
        </Row>
      </Group>
      <Group title="截图" footer="截图时拖动框选，按 Tab 切换窗口和控件，按 Esc 取消。选好区域后按 Ctrl + L 滚动截图。">
        <HotkeyRow />
        <Row
          stacked
          label="识别文字"
          description={settings().shot.ocr === "local"
            ? "本地离线识别中、英、日文，截图不会上传。"
            : "截图将上传至已配置的 AI 服务，模型需支持识图。很长的滚动截图仍在本地识别。"}
        >
          <Segmented
            testID="shot-ocr"
            accessibilityLabel="识别文字的方式"
            options={OCR_OPTIONS}
            value={settings().shot.ocr}
            onChange={(v) => {
              if (v === "ai" && !aiConfigured()) return needsModel.set(true);
              needsModel.set(false);
              const ocr = v === "ai" ? "ai" : "local";
              updateSettings((s) => ({ ...s, shot: { ...s.shot, ocr } }));
            }}
          />
          <If when={needsModel() && !aiConfigured()}>
            <Text class="text-xs text-warning">请先配置支持识图的 AI 模型。当前仍使用本地识别。</Text>
            <Button
              testID="shot-configure-ai"
              class="self-start"
              size="sm"
              label="去配置模型"
              onPress={() => setSettingsSection("ai")}
            />
          </If>
        </Row>
      </Group>
    </View>
  );
}
