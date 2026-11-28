// 在线升级（旧版 Velopack + R2，NSH 版改为 GitHub Releases）：nsh.json 的 updater.github 指向本仓库，
// 程序读取最新 Release 的 latest.json 并用 updater.publicKey 验签；下载、替换、重启由 nsh/updater 完成，
// 询问界面用 NSH 内置的提示（新版本说明、跳过此版本、稍后提醒、安装并重启 / 退出时安装）。
// 开发运行（nsh run / nsh test）时检查总是「没有更新」。
import { promptForUpdate } from "nsh/updater";

const STARTUP_DELAY_MS = 30_000;
const INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 启动 30 秒后、之后每 6 小时静默检查：有新版本才提示，用户跳过的版本不再提示 */
export function startUpdateChecks(): void {
  const quiet = () => void promptForUpdate({ quiet: true, locale: "zh-CN" }).catch(() => {});
  setTimeout(quiet, STARTUP_DELAY_MS);
  setInterval(quiet, INTERVAL_MS);
}

/** 用户点「检查更新」：已是最新、检查失败也会告诉用户 */
export function checkForUpdatesNow(): void {
  void promptForUpdate({ locale: "zh-CN" }).catch(() => {});
}
