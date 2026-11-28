// Quick Translator —— NSH 重写版入口
// 旧版对应：DC.Translator（WPF）主窗口 + 托盘 + 全局热键 + 划词弹窗
// 范围（按需求裁剪）：查词/翻译 + 多源结果 + 发音 + 复制。
// 不做：收藏、单词复习、国际化（界面纯中文）、OCR 截图取词（后期扩展）。
// API 依据 .nsh/types（nsh 0.7.2）：
//   Tray.set(TrayOptions)（desktop.d.ts:303）、GlobalShortcut.register(shortcut, onPress)（:310）、
//   Window.open(() => Element, WindowOptions)（:36，options.id 必填）、
//   Application.setQuitMode("explicit")（:543，关窗不退出、驻留托盘）、
//   Clipboard.readText()（index.d.ts:391）、Input 来自 nsh/base（base.d.ts:6444）。
import { mount, signal, token } from "nsh";
import { Window, Application, Tray, GlobalShortcut } from "nsh/desktop";
import { View, Text, Scroll, Clipboard } from "nsh";
import { Input } from "nsh/base";
import { createLookup } from "./src/lookup";
import { ResultCard } from "./src/components/ResultCard";
import { SettingsWindow } from "./src/components/SettingsWindow";
import { loadSettings, settings } from "./src/settings";
import { setHelperCallbacks, watchHelperSettings } from "./src/helperProc";

// 主窗口开闭（受控）：右上角 X 关闭只是隐藏，托盘菜单可再打开。
const mainOpen = signal(true);
// 设置窗口开闭（kind: dialog，Escape/关钮可关）
const settingsOpen = signal(false);

// ---------- 全局热键动作：读剪贴板 → 弹窗翻译（对应旧版划词取词） ----------
function openQuickLookup() {
  Clipboard.readText()
    .then((text) => {
      const trimmed = text.trim();
      Window.open(() => <QuickLookup text={trimmed || "剪贴板没有文本"} />, {
        id: "quick-lookup",
        kind: "popup", // 无边框、失焦自动关闭，适合划词小窗
        defaultSize: { width: 400, height: 260 },
      });
    })
    .catch(() => {
      /* 剪贴板不可用 */
    });
}

// ---------- 主窗口 ----------
function MainApp() {
  const lookup = createLookup();
  const input = signal("");

  return (
    <View style={{ flex: 1, backgroundColor: token("bg") }}>
      {/* 输入行 */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          padding: 12,
          borderBottomWidth: 1,
          borderColor: token("border"),
        }}
      >
        <Input
          testID="query-input"
          value={input()}
          onChange={(e) => input.set(e.value)}
          onSubmit={() => lookup.run(input())}
          placeholder="输入单词或句子，回车查询"
          selectTextOnFocus
          style={{ flex: 1, color: token("fg"), fontSize: 14 }}
        />
        <Text onPress={() => lookup.run(input())} style={{ color: token("accentFg"), fontSize: 14 }}>
          查询
        </Text>
      </View>

      {/* 结果列表：每个翻译源一张卡片 */}
      <Scroll style={{ flex: 1 }}>
        <View style={{ padding: 12, gap: 10 }}>
          <Each of={lookup.slots()} key="index">
            {(slot) => <ResultCard slot={slot()} />}
          </Each>
        </View>
      </Scroll>

      <Text style={{ color: token("muted"), fontSize: 11, padding: 8 }}>
        全局热键 Alt+Q：翻译剪贴板内容；选中后长按配置的鼠标键也可取词
      </Text>
    </View>
  );
}

// ---------- 划词弹窗 ----------
function QuickLookup(props: { text: string }) {
  const lookup = createLookup(props.text); // 打开即查
  return (
    <View style={{ flex: 1, backgroundColor: token("bg"), padding: 12, gap: 8 }}>
      <Text style={{ color: token("muted"), fontSize: 12, numberOfLines: 2 }}>{props.text}</Text>
      <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 8 }}>
          <Each of={lookup.slots()} key="index">
            {(slot) => <ResultCard slot={slot()} compact />}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}

// ---------- 桌面集成：托盘 + 全局热键（需 capabilities.application: true） ----------
// 关闭最后一个窗口不退出（驻留托盘）；托盘菜单可重新打开主窗口。
Application.setQuitMode("explicit");

Tray.set({
  tooltip: "Quick Translator",
  menu: [
    { label: "划词翻译（Alt+Q）", onSelect: openQuickLookup },
    { label: "显示主窗口", onSelect: () => mainOpen.set(true) },
    { label: "设置", onSelect: () => settingsOpen.set(true) },
    { label: "退出", onSelect: () => Application.quit() },
  ],
});

GlobalShortcut.register("alt+q", openQuickLookup).catch(() => {
  // 热键被其他程序占用时不致命：主窗口仍可用
});

// ---------- 应用根：主窗口 + 设置窗口（受控开闭） ----------
function AppRoot() {
  return (
    <>
      <Window
        id="main"
        title="Quick Translator"
        open={mainOpen()}
        onOpenChange={(e) => mainOpen.set(e.open)}
        defaultSize={{ width: 440, height: 600 }}
        minSize={{ width: 340, height: 420 }}
      >
        <MainApp />
      </Window>
      <Window
        id="settings"
        title="设置"
        kind="dialog"
        open={settingsOpen()}
        onOpenChange={(e) => settingsOpen.set(e.open)}
        defaultSize={{ width: 480, height: 640 }}
      >
        <SettingsWindow />
      </Window>
    </>
  );
}

// 启动时加载持久化设置（${dataDir}/settings.json），完成后再挂载（AI 源读 settings()）；
// helper 回调注入 + 设置变更自动重启鼠标钩子进程。
setHelperCallbacks({
  onCaptured: () => openQuickLookup(),
  onStatus: (line) => console.log(line), // dev 会话日志可见（nsh run 终端）
});
loadSettings()
  .finally(() => {
    watchHelperSettings();
    mount(AppRoot);
  });
