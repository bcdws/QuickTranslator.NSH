// Quick Translator —— NSH 版应用外壳：窗口、托盘、全局热键、取词 helper 接线。页面逻辑在 src/pages。
// 旧版对应：DC.Translator（WPF）App + Bootstrapper。
import { appInfo, computed, effect, mount, signal, Clipboard, Notifications } from "nsh";
import { flushLog, log, logError, setDebugLogging, textInfo } from "./src/log";
import { Window, Application, Menu, Tray } from "nsh/desktop";
import { MainWindow } from "./src/pages/MainWindow";
import {
  closeDetail,
  detailWord,
  isReviewOpen,
  isSettingsOpen,
  mainTab,
  openSettings,
  setReviewOpen,
  setSettingsOpen,
} from "./src/store/nav";
import { ReviewPage, REVIEW_WINDOW_ID } from "./src/pages/ReviewPage";
import { startReviewReminders } from "./src/reminder";
import { StarDetailPage } from "./src/pages/StarDetailPage";
import { HIDDEN_TITLE_BAR, WindowFrame } from "./src/ui";
import { openPopup } from "./src/popupWindow";
import { SettingsPage, confirmSettingsLeave } from "./src/pages/SettingsPage";
import { isFirstRun, flushSettings, loadSettings, menuShortcut, settings } from "./src/settings";
import { isLinkOrPath } from "./src/links";
import { launchAtLogin, setLaunchAtLogin } from "./src/launch";
import { watchTheme } from "./src/theme";
import { flushLibrary, loadLibrary } from "./src/store/library";
import { loadUsage } from "./src/store/usage";
import {
  capturePaused,
  focusAppWindow,
  refreshIconsAfterUpdate,
  setCapturePaused,
  setHelperCallbacks,
  watchHelperSettings,
  type CapturedInfo,
} from "./src/helperProc";
import { AI_OCR_PROMPT, focusFromShot, readShotImage, setShotCallbacks, startShot, watchShotSettings, type ShotResult } from "./src/shotProc";
import { aiConfigured, chat } from "./src/ai";

import { extractSentence, type CaptureContext } from "./src/context";
import trayIcon from "./assets/app-32.png";
import { checkForUpdatesNow, startUpdateChecks } from "./src/update";
import { startAutoSync, syncConfigured, syncNow } from "./src/sync";

// 窗口开闭（受控）：关闭只是隐藏，托盘菜单可再打开
// 启动时驻留托盘（旧版行为）；第一次运行时打开主窗口并提示用法
const mainOpen = signal(false);


// ---------- 划词弹框 ----------

// 取词路径：helper 带出 title/段落 + 鼠标物理像素坐标，主程序提取句子后随查询传给 AI 源
function openQuickLookupWith(info: CapturedInfo) {
  // helper 用 UI Automation 直接读到选中文本时不经剪贴板；否则文本是它刚 Ctrl+C 复制进剪贴板的
  const read = info.text !== undefined ? Promise.resolve(info.text) : Clipboard.readText();
  const started = Date.now();
  read
    .then(async (text) => {
      const trimmed = text.trim();
      log("popup", "text", { from: info.text !== undefined ? "uia" : "clipboard", text: textInfo(trimmed), ms: Date.now() - started });
      // 取词复制的内容读到后，把用户原来的剪贴板文本放回去
      if (info.text === undefined && info.previous !== undefined && info.previous !== text)
        Clipboard.writeText(info.previous).catch(() => {});
      if (!trimmed) return log("popup", "skip", { reason: "empty" });
      // 取到的是网址或文件路径：不翻译，也不打开
      if (isLinkOrPath(trimmed)) return log("popup", "skip", { reason: "link-or-path" });
      const context: CaptureContext = { title: info.title, context: extractSentence(info.paragraph, trimmed), x: info.x, y: info.y };
      // 主程序在后台时系统常常不让弹框拿焦点（失焦关闭、Esc 就不灵）：请 helper 把它切到前台
      openPopup(trimmed, context, focusAppWindow);
    })
    .catch((e) => logError("popup", "open-failed", e));
}

// ---------- 截图翻译 / 识别文字（shot.exe） ----------

function notify(body: string) {
  Notifications.show({ id: "shot", title: "Quick Translator", body }).catch(() => false);
}

async function handleShotResult(r: ShotResult) {
  let text = r.text;
  if (r.ocrError) {
    // 本地模型用不了（文件缺失、运行库加载失败）：不自动改发给模型——用户选的是不上传截图
    notify("本地文字识别出错（" + r.ocrError + "）。可以在「设置 → 取词与截图」改用 AI 识图。");
    return;
  }
  if (text === undefined) {
    // 设置为 AI 识图：截图发给模型
    if (settings().shot.ocr !== "ai" || !aiConfigured()) {
      notify("请在「设置 → AI 模型」配置接口，并在「取词与截图」选择 AI 识图。");
      return;
    }
    try {
      text = await chat({
        system: AI_OCR_PROMPT,
        user: "Transcribe the text in this image.",
        image: await readShotImage(r.image),
        purpose: "ocr",
        temperature: 0,
      });
    } catch (e) {
      logError("shot", "ai-ocr-failed", e);
      notify("识别截图里的文字失败：" + String((e as Error)?.message ?? e));
      return;
    }
  }
  text = text.trim();
  log("shot", "text", { action: r.action, text: textInfo(text) });
  if (!text) {
    notify("截图里没有识别到文字。");
    return;
  }
  if (r.action === "ocr") {
    await Clipboard.writeText(text).catch((e) => logError("shot", "copy-failed", e));
    notify(`已复制识别出的文字（${text.length} 个字）`);
    return;
  }
  // 弹框放在截图区域的左下角下面
  openPopup(text, { title: "", context: "", x: r.x, y: r.y + Math.max(0, r.h - 1) }, focusFromShot);
}

// ---------- 桌面集成：托盘 + 全局热键 ----------
Application.setQuitMode("explicit");

// 托盘：暂停取词、开机启动是勾选项，提示文字显示已暂停（effect 跟随状态刷新）
const trayShortcut = computed(() => menuShortcut(settings().shot.hotkey));
effect(() => {
  const paused = capturePaused();
  Tray.set({
    icon: trayIcon,
    tooltip: paused ? "Quick Translator（已暂停取词）" : "Quick Translator",
    menu: [
      { label: "截图", shortcut: trayShortcut(), onSelect: () => startShot() },
      { label: "显示主窗口", onSelect: () => showMain() },
      { label: "复习", onSelect: () => openReview() },
      { type: "separator" },
      { label: "暂停取词", checked: paused, onSelect: () => setCapturePaused(!paused) },
      { label: "开机启动", checked: launchAtLogin(), onSelect: () => setLaunchAtLogin(!launchAtLogin()) },
      syncConfigured() && { label: "立即同步收藏", onSelect: () => void syncNow() },
      { label: "检查更新", onSelect: () => {
        openSettings("about");
        checkForUpdatesNow();
      } },
      { label: "设置", onSelect: () => openSettings() },
      { type: "separator" },
      { label: "退出", onSelect: () => void requestQuit() },
    ],
    onClick: () => showMain(),
  });
});

function openReview() {
  setReviewOpen(true);
  const w = Window.get(REVIEW_WINDOW_ID);
  w?.restore();
  w?.focus();
}

function showMain() {
  mainOpen.set(true);
  const w = Window.get("main");
  w?.restore();
  w?.focus();
}

// 应用菜单：macOS 的菜单栏；Windows / Linux 不显示，但快捷键在窗口有焦点时同样可用
Menu.setApplicationMenu([
  {
    label: "Quick Translator",
    submenu: [
      { label: "复习", shortcut: "mod+r", onSelect: () => openReview() },
      { label: "设置", shortcut: "mod+,", onSelect: () => openSettings() },
      { type: "separator" },
      { label: "退出", role: "quit" },
    ],
  },
]);

// ---------- 应用根 ----------
function AppRoot() {
  return (
    <>
      <Window
        id="main"
        defaultPosition="center"
        restoreBounds
        title="Quick Translator"
        open={mainOpen()}
        onOpenChange={(e) => mainOpen.set(e.open)}
        closeOnEscape={mainTab() === "lookup"}
        defaultSize={{ width: 460, height: 620 }}
        minSize={{ width: 360, height: 420 }}
        titleBar={HIDDEN_TITLE_BAR}
      >
        <WindowFrame title="Quick Translator">
          <MainWindow onOpenSettings={() => openSettings()} />
        </WindowFrame>
      </Window>
      <Window
        id="settings"
        taskbar
        defaultPosition="center"
        restoreBounds
        title="设置"
        open={isSettingsOpen()}
        closeOnPress={false}
        onClosePress={async () => {
          if (await confirmSettingsLeave()) setSettingsOpen(false);
        }}
        onOpenChange={(e) => setSettingsOpen(e.open)}
        defaultSize={{ width: 736, height: 620 }}
        minSize={{ width: 560, height: 420 }}
        titleBar={HIDDEN_TITLE_BAR}
      >
        <WindowFrame title="设置">
          <SettingsPage />
        </WindowFrame>
      </Window>
      <Window
        id="star-detail"
        taskbar
        defaultPosition="center"
        restoreBounds
        title="收藏详情"
        open={detailWord() !== null}
        onOpenChange={(e) => {
          if (!e.open) closeDetail();
        }}
        closeOnEscape
        defaultSize={{ width: 480, height: 600 }}
        minSize={{ width: 380, height: 360 }}
        titleBar={HIDDEN_TITLE_BAR}
      >
        <WindowFrame title="收藏详情">
          <StarDetailPage />
        </WindowFrame>
      </Window>
      <Window
        id={REVIEW_WINDOW_ID}
        taskbar
        defaultPosition="center"
        restoreBounds
        title="复习"
        open={isReviewOpen()}
        onOpenChange={(e) => setReviewOpen(e.open)}
        closeOnEscape
        defaultSize={{ width: 520, height: 620 }}
        minSize={{ width: 420, height: 480 }}
        titleBar={HIDDEN_TITLE_BAR}
      >
        <WindowFrame title="复习">
          <ReviewPage />
        </WindowFrame>
      </Window>
    </>
  );
}

setHelperCallbacks({ onCaptured: (info) => openQuickLookupWith(info) });
setShotCallbacks({ onResult: (r) => void handleShotResult(r).catch((e) => logError("shot", "result-failed", e)) });
// 单实例（nsh.json singleInstance）：二次启动唤起已有实例的主窗口
Application.on("secondInstance", () => showMain());
// 系统要求显示程序（macOS 点 Dock 图标等）
Application.on("reopen", () => showMain());

// 用户要求退出（Ctrl+Q、应用菜单的“退出”、系统会话结束）：先把待写改动 flush，再真正退出。
// 有 quitRequest 监听时，这几条路径不会自行退出，由这里调用 quit()；quit 监听返回的 promise 会被等待（最多 200ms）。
async function requestQuit() {
  if (await confirmSettingsLeave()) Application.quit();
}
Application.on("quitRequest", () => void requestQuit());
// 退出（含安装更新后的重启）时把还在合并窗口里的改动写完：返回 promise，NSH 会等它（最多 200ms）
Application.on("quit", () => {
  log("app", "quit");
  return Promise.all([flushLibrary(), flushSettings(), flushLog()]).then(() => {});
});

Promise.all([loadSettings(), loadLibrary(), loadUsage()]).finally(() => {
  // 调试日志跟随设置开关（设置「关于 → 记录调试日志」）
  const debugLog = computed(() => settings().debugLog);
  effect(() => void setDebugLogging(debugLog()));
  log("app", "start", { version: appInfo().version, firstRun: isFirstRun() });
  watchTheme();
  watchHelperSettings();
  void refreshIconsAfterUpdate();
  watchShotSettings();
  startReviewReminders(openReview);
  startUpdateChecks();
  startAutoSync();
  if (isFirstRun()) mainOpen.set(true);
  mount(AppRoot);
});
