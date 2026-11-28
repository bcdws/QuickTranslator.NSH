// Quick Translator —— NSH 版应用外壳：窗口、托盘、全局热键、取词 helper 接线。页面逻辑在 src/pages。
// 旧版对应：DC.Translator（WPF）App + Bootstrapper。
import { effect, mount, signal, Clipboard } from "nsh";
import { Window, Application, Menu, Tray, GlobalShortcut, type WindowRef } from "nsh/desktop";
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
import { PopupPage, POPUP_ID } from "./src/pages/PopupPage";
import { SettingsPage } from "./src/pages/SettingsPage";
import { isFirstRun, flushSettings, loadSettings, settings, updateSettings } from "./src/settings";
import { openIfLink } from "./src/links";
import { launchAtLogin, setLaunchAtLogin } from "./src/launch";
import { watchTheme } from "./src/theme";
import { flushLibrary, loadLibrary } from "./src/store/library";
import { loadUsage } from "./src/store/usage";
import { capturePaused, setCapturePaused, setHelperCallbacks, watchHelperSettings, type CapturedInfo } from "./src/helperProc";
import { extractSentence, type CaptureContext } from "./src/context";
import { placePopup } from "./src/popupPlacement";
import trayIcon from "./assets/app-32.png";
import { checkForUpdatesNow, isUpdateWindowOpen, setUpdateWindowOpen, startUpdateChecks } from "./src/update";
import { UpdatePage, UPDATE_WINDOW_ID } from "./src/pages/UpdatePage";
import { startAutoSync, syncConfigured, syncNow } from "./src/sync";

// 窗口开闭（受控）：关闭只是隐藏，托盘菜单可再打开
// 启动时驻留托盘（旧版行为）；第一次运行时打开主窗口并提示用法
const mainOpen = signal(false);

// 弹框宽度档位（旧版 PopupWidth 360–640，默认 420）
const POPUP_WIDTH = { narrow: 360, normal: 420, wide: 560 } as const;
const POPUP_HEIGHT = 320;

// ---------- 划词弹框 ----------

function openQuickLookup() {
  openQuickLookupWith(null);
}

// 取词路径：helper 带出 app/title/段落 + 鼠标物理像素坐标，主程序提取句子后随查询传给 AI 源
function openQuickLookupWith(info: CapturedInfo | null) {
  Clipboard.readText()
    .then(async (text) => {
      const trimmed = text.trim();
      // 取词复制的内容读到后，把用户原来的剪贴板文本放回去
      if (info?.previous !== undefined && info.previous !== text) Clipboard.writeText(info.previous).catch(() => {});
      if (!trimmed) return;
      // 取到的是网址或文件路径：直接打开，不翻译（设置「打开网址和路径」）
      if (info && settings().openLinks && (await openIfLink(trimmed))) return;
      // 用户拖动缩放过就用记住的大小，否则按「弹框宽度」档位
      const size = settings().popupSize ?? { width: POPUP_WIDTH[settings().popupWidth], height: POPUP_HEIGHT };
      const context: CaptureContext | null = info
        ? { app: info.app, title: info.title, context: extractSentence(info.paragraph, trimmed), x: info.x, y: info.y }
        : null;
      Window.get(POPUP_ID)?.close();
      const popup = Window.open(() => <PopupPage text={trimmed} context={context} />, {
        id: POPUP_ID,
        title: "划词翻译",
        kind: "popup", // 无边框、失焦关闭
        defaultSize: size,
        minSize: { width: 280, height: 160 },
        resizable: true,
        closeOnEscape: true,
        ...(context?.x !== undefined && context?.y !== undefined
          ? { defaultPosition: placePopup(context.x, context.y, size.width, size.height) }
          : { defaultPosition: "center" as const }),
      });
      rememberPopupSize(popup, size);
    })
    .catch(() => {});
}

// 手动缩放弹框后记住大小（移动不算；连续拖动只在停下后保存一次）
function rememberPopupSize(popup: WindowRef, opened: { width: number; height: number }) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  popup.on("boundsChange", (e) => {
    const { width, height } = e.bounds.size;
    if (Math.abs(width - opened.width) < 2 && Math.abs(height - opened.height) < 2) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const w = Math.round(width);
      const h = Math.round(height);
      const saved = settings().popupSize;
      if (saved?.width !== w || saved?.height !== h) updateSettings((s) => ({ ...s, popupSize: { width: w, height: h } }));
    }, 400);
  });
}

// ---------- 桌面集成：托盘 + 全局热键 ----------
Application.setQuitMode("explicit");

// 托盘：暂停取词、开机启动是勾选项，提示文字显示已暂停（effect 跟随状态刷新）
effect(() => {
  const paused = capturePaused();
  Tray.set({
    icon: trayIcon,
    tooltip: paused ? "Quick Translator（已暂停取词）" : "Quick Translator",
    menu: [
      { label: "翻译剪贴板", shortcut: "alt+q", onSelect: openQuickLookup },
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
      { label: "退出", onSelect: () => Application.quit() },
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

GlobalShortcut.register("alt+q", openQuickLookup).catch(() => {});

// 应用菜单：macOS 的菜单栏；Windows / Linux 不显示，但快捷键在窗口有焦点时同样可用
Menu.setApplicationMenu([
  {
    label: "Quick Translator",
    submenu: [
      { label: "翻译剪贴板", shortcut: "alt+q", onSelect: openQuickLookup },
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
      >
        <MainWindow onOpenSettings={() => openSettings()} />
      </Window>
      <Window
        id="settings"
        taskbar
        defaultPosition="center"
        restoreBounds
        title="设置"
        open={isSettingsOpen()}
        onOpenChange={(e) => setSettingsOpen(e.open)}
        defaultSize={{ width: 640, height: 560 }}
        minSize={{ width: 520, height: 420 }}
      >
        <SettingsPage />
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
      >
        <StarDetailPage />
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
      >
        <ReviewPage />
      </Window>
      <Window
        id={UPDATE_WINDOW_ID}
        taskbar
        title="软件更新"
        defaultPosition="center"
        open={isUpdateWindowOpen()}
        onOpenChange={(e) => setUpdateWindowOpen(e.open)}
        closeOnEscape
        defaultSize={{ width: 500, height: 460 }}
        minSize={{ width: 420, height: 340 }}
      >
        <UpdatePage />
      </Window>
    </>
  );
}

setHelperCallbacks({
  onCaptured: (info) => openQuickLookupWith(info),
  onStatus: (line) => console.log(line),
});
// 单实例（nsh.json singleInstance）：二次启动唤起已有实例的主窗口
Application.on("secondInstance", () => showMain());
// 系统要求显示程序（macOS 点 Dock 图标等）
Application.on("reopen", () => showMain());

// 用户要求退出（Ctrl+Q、应用菜单的“退出”、系统会话结束）：先把待写改动 flush，再真正退出。
// 有 quitRequest 监听时，这几条路径不会自行退出，由这里调用 quit()；quit 监听返回的 promise 会被等待（最多 200ms）。
Application.on("quitRequest", () => Application.quit());
// 退出（含安装更新后的重启）时把还在合并窗口里的改动写完：返回 promise，NSH 会等它（最多 200ms）
Application.on("quit", () => Promise.all([flushLibrary(), flushSettings()]).then(() => {}));

Promise.all([loadSettings(), loadLibrary(), loadUsage()]).finally(() => {
  watchTheme();
  watchHelperSettings();
  startReviewReminders(openReview);
  startUpdateChecks();
  startAutoSync();
  if (isFirstRun()) mainOpen.set(true);
  mount(AppRoot);
});
