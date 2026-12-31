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
import { errorText } from "./util";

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

function message(e: unknown): string {
  const m = errorText(e);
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
  const phase = untracked(state).phase;
  // 正在检查、下载或已下载好时不重复检查（进度就在眼前）
  if (phase === "checking" || phase === "downloading" || phase === "ready") return;
  if (phase === "available") return manual ? download() : undefined;
  state.set({ phase: "checking", manual });
  try {
    const update = await checkForUpdate({ locale: "zh-CN" });
    if (!update) {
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
    if (manual) await download();
    else if (untracked(settings).autoUpdate && update.canInstall) await download(true);
  } catch (e) {
    state.set({ phase: "error", message: message(e) });
  }
}

/** 把 400ms 合并窗口里的设置写完，再让 updater 退出（退出监听最多只等 200ms） */
const saveAll = () => Promise.all([flushSettings(), flushLibrary()]);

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
      await saveAll();
      await installOnQuit();
    }
    state.set({ phase: "ready", update, onQuit: silent });
  } catch (e) {
    state.set({ phase: "error", message: message(e), update });
  }
}

async function install(onQuit: boolean): Promise<void> {
  const s = untracked(state);
  if (s.phase !== "ready") return;
  try {
    await saveAll();
    // 立即安装：成功时程序退出并以新版本启动，不会返回
    await (onQuit ? installOnQuit() : installAndRestart());
    if (onQuit) state.set({ ...s, onQuit });
  } catch (e) {
    state.set({ phase: "error", message: message(e), update: s.update });
  }
}
export const installNow = () => install(false);
export const installLater = () => install(true);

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
export const checkForUpdatesNow = () => void checkUpdates(true);
