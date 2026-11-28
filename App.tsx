// Quick Translator —— NSH 版应用外壳：窗口、托盘、全局热键、取词 helper 接线。页面逻辑在 src/pages。
// 旧版对应：DC.Translator（WPF）App + Bootstrapper。
import { mount, signal, Clipboard } from "nsh";
import { Window, Application, Tray, GlobalShortcut } from "nsh/desktop";
import { MainWindow } from "./src/pages/MainWindow";
import { closeDetail, detailWord, isReviewOpen, mainTab, setReviewOpen } from "./src/store/nav";
import { ReviewPage, REVIEW_WINDOW_ID } from "./src/pages/ReviewPage";
import { startReviewReminders } from "./src/reminder";
import { StarDetailPage } from "./src/pages/StarDetailPage";
import { PopupPage, POPUP_ID } from "./src/pages/PopupPage";
import { SettingsPage } from "./src/pages/SettingsPage";
import { loadSettings } from "./src/settings";
import { watchTheme } from "./src/theme";
import { flushLibrary, loadLibrary } from "./src/store/library";
import { loadUsage } from "./src/store/usage";
import { setHelperCallbacks, watchHelperSettings, type CapturedInfo } from "./src/helperProc";
import { extractSentence, type CaptureContext } from "./src/context";
import { placePopup } from "./src/popupPlacement";

// 窗口开闭（受控）：关闭只是隐藏，托盘菜单可再打开
const mainOpen = signal(true);
const settingsOpen = signal(false);

const POPUP_SIZE = { width: 400, height: 300 };

// ---------- 划词弹框 ----------

function openQuickLookup() {
  openQuickLookupWith(null);
}

// 取词路径：helper 带出 app/title/段落 + 鼠标物理像素坐标，主程序提取句子后随查询传给 AI 源
function openQuickLookupWith(info: CapturedInfo | null) {
  Clipboard.readText()
    .then((text) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const context: CaptureContext | null = info
        ? { app: info.app, title: info.title, context: extractSentence(info.paragraph, trimmed), x: info.x, y: info.y }
        : null;
      Window.get(POPUP_ID)?.close();
      Window.open(() => <PopupPage text={trimmed} context={context} />, {
        id: POPUP_ID,
        title: "划词翻译",
        kind: "popup", // 无边框、失焦关闭
        defaultSize: POPUP_SIZE,
        minSize: { width: 280, height: 160 },
        resizable: true,
        closeOnEscape: true,
        ...(context?.x !== undefined && context?.y !== undefined
          ? { defaultPosition: placePopup(context.x, context.y, POPUP_SIZE.width, POPUP_SIZE.height) }
          : {}),
      });
    })
    .catch(() => {});
}

// ---------- 桌面集成：托盘 + 全局热键 ----------
Application.setQuitMode("explicit");

Tray.set({
  tooltip: "Quick Translator",
  menu: [
    { label: "翻译剪贴板", shortcut: "alt+q", onSelect: openQuickLookup },
    { label: "显示主窗口", onSelect: () => showMain() },
    { label: "复习", onSelect: () => openReview() },
    { label: "设置", onSelect: () => settingsOpen.set(true) },
    { type: "separator" },
    { label: "退出", onSelect: () => Application.quit() },
  ],
  onClick: () => showMain(),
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

// ---------- 应用根 ----------
function AppRoot() {
  return (
    <>
      <Window
        id="main"
        title="Quick Translator"
        open={mainOpen()}
        onOpenChange={(e) => mainOpen.set(e.open)}
        closeOnEscape={mainTab() === "lookup"}
        defaultSize={{ width: 460, height: 620 }}
        minSize={{ width: 360, height: 420 }}
      >
        <MainWindow onOpenSettings={() => settingsOpen.set(true)} />
      </Window>
      <Window
        id="settings"
        title="设置"
        kind="dialog"
        open={settingsOpen()}
        onOpenChange={(e) => settingsOpen.set(e.open)}
        defaultSize={{ width: 640, height: 560 }}
        minSize={{ width: 520, height: 420 }}
      >
        <SettingsPage />
      </Window>
      <Window
        id="star-detail"
        title="收藏详情"
        kind="dialog"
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
        title="复习"
        open={isReviewOpen()}
        onOpenChange={(e) => setReviewOpen(e.open)}
        closeOnEscape
        defaultSize={{ width: 520, height: 620 }}
        minSize={{ width: 420, height: 480 }}
      >
        <ReviewPage />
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

Application.on("quit", () => flushLibrary());

Promise.all([loadSettings(), loadLibrary(), loadUsage()]).finally(() => {
  watchTheme();
  watchHelperSettings();
  startReviewReminders(openReview);
  mount(AppRoot);
});
