// 在线升级（旧版 Velopack + R2，NSH 版改为 GitHub Releases）：nsh.json 的 updater.github 指向本仓库，
// 程序读取最新 Release 的 latest.json 并用 updater.publicKey 验签；下载、替换、重启由 nsh/updater 完成。
// 不再单独弹「软件更新」窗口：检查结果、下载进度、安装按钮都显示在设置「关于」里
// （UpdateStatusLine），弹窗会挡住正在看的页面，进度也看不到。
// 同一时刻只有一次检查 / 下载：重复点「检查更新」直接复用当前状态（NSH 的 updater 不允许并发操作）。
// 开发运行（nsh run / nsh test）时检查总是「没有更新」。
import { signal, untracked, Storage } from "nsh";
import { checkForUpdate, downloadUpdate, installAndRestart, installOnQuit, type AppUpdate } from "nsh/updater";
import { flushSettings, settings } from "./settings";
import { flushLibrary } from "./store/library";

export type UpdateState =
  | { phase: "idle" }
  | { phase: "checking"; manual: boolean }
  | { phase: "upToDate"; at: number }
  | { phase: "available"; update: AppUpdate }
  | { phase: "downloading"; update: AppUpdate }
  | { phase: "ready"; update: AppUpdate; onQuit: boolean }
  | { phase: "error"; message: string; update?: AppUpdate };

const state = signal<UpdateState>({ phase: "idle" });
// 下载进度单独一个 signal：进度每次变化只更新进度条，不让「关于」其他部分重建 / 重播动效
const progress = signal<{ received: number; total: number | null }>({ received: 0, total: null });
export const updateProgress = () => progress();

export const updateState = () => state();

const STARTUP_DELAY_MS = 30_000;
const INTERVAL_MS = 6 * 60 * 60 * 1000;
const SKIP_KEY = "update:skipVersion";

const busy = () => {
  const p = untracked(state).phase;
  return p === "checking" || p === "downloading";
};

function message(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  if (/network|fetch|timed? ?out|dns|connect/i.test(m)) return "连不上 GitHub，请检查网络后重试";
  if (/signature|verify/i.test(m)) return "更新文件验证失败，已放弃（请从发布页手动下载）";
  return m;
}

/**
 * 检查新版本：结果全部显示在「关于」里，不弹窗。
 * manual：用户点的「检查更新」——发现新版本就开始下载并在「关于」里显示进度；
 *         静默检查（启动、定时）只在开启自动更新时后台下载、退出时安装。
 * 已是最新 / 检查失败也只更新状态。
 */
export async function checkUpdates(manual: boolean): Promise<void> {
  // 下载中重复点「检查更新」不再做任何事（进度就在眼前）；检查中也直接返回
  if (busy()) return;
  const phase = untracked(state).phase;
  if (phase === "available") {
    if (manual) await download(false);
    return;
  }
  if (phase === "ready") return;
  state.set({ phase: "checking", manual });
  try {
    const update = await checkForUpdate({ locale: "zh-CN" });
    if (!update) {
      // 已是最新：不弹窗，「关于」里检查更新按钮下显示结果
      state.set({ phase: "upToDate", at: Date.now() });
      return;
    }
    const skipped = await Storage.getItem(SKIP_KEY).catch(() => null);
    if (!manual && skipped === update.version) {
      state.set({ phase: "idle" });
      return;
    }
    state.set({ phase: "available", update });
    // 手动检查 → 立即下载（进度显示在关于页）；静默检查且开了自动更新 → 后台下载、退出时安装
    if (manual) {
      await download(false);
    } else if (untracked(() => settings().autoUpdate) && update.canInstall) {
      await download(true);
    }
  } catch (e) {
    // 检查失败：不弹窗，「关于」里显示原因（静默检查失败时不打扰）
    state.set({ phase: "error", message: message(e) });
  }
}

/** 下载当前找到的更新；silent 时下载完放到退出时安装、不打扰用户 */
export async function download(silent = false): Promise<void> {
  const s = untracked(state);
  if (s.phase !== "available" && !(s.phase === "error" && s.update)) return;
  const update = s.update!;
  if (!update.canInstall) return;
  progress.set({ received: 0, total: null });
  state.set({ phase: "downloading", update });
  try {
    await downloadUpdate(({ received, total }) => progress.set({ received, total: total ?? null }));
    if (silent) {
      await Promise.all([flushSettings(), flushLibrary()]);
      await installOnQuit();
      state.set({ phase: "ready", update, onQuit: true });
    } else {
      state.set({ phase: "ready", update, onQuit: false });
    }
  } catch (e) {
    state.set({ phase: "error", message: message(e), update });
  }
}

export async function installNow(): Promise<void> {
  const s = untracked(state);
  if (s.phase !== "ready") return;
  try {
    // 先把 400ms 合并窗口里的设置写完，再让 updater 退出重启（退出监听最多只等 200ms）
    await Promise.all([flushSettings(), flushLibrary()]);
    await installAndRestart(); // 成功时程序退出并以新版本启动，不会返回
  } catch (e) {
    state.set({ phase: "error", message: message(e), update: s.update });
  }
}

export async function installLater(): Promise<void> {
  const s = untracked(state);
  if (s.phase !== "ready") return;
  try {
    await Promise.all([flushSettings(), flushLibrary()]);
    await installOnQuit();
    state.set({ phase: "ready", update: s.update, onQuit: true });
  } catch (e) {
    state.set({ phase: "error", message: message(e), update: s.update });
  }
}

export async function skipVersion(): Promise<void> {
  const s = untracked(state);
  if (s.phase === "available") await Storage.setItem(SKIP_KEY, s.update.version).catch(() => {});
  state.set({ phase: "idle" });
}

/** 启动 30 秒后、之后每 6 小时静默检查 */
export function startUpdateChecks(): void {
  setTimeout(() => void checkUpdates(false), STARTUP_DELAY_MS);
  setInterval(() => void checkUpdates(false), INTERVAL_MS);
}

/** 用户点「检查更新」 */
export function checkForUpdatesNow(): void {
  void checkUpdates(true);
}
