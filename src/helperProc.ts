// 鼠标取词助手 helper.exe：长按鼠标键 → captured 事件 → 划词弹框。进程管理见 childProc.ts。
// helper.exe 内部有系统互斥体，后起者等前一个退出，不会同时挂两个鼠标钩子。
import { appInfo, computed, effect, signal, Storage } from "nsh";
import helperUrl from "../helper/helper.exe?url";
import { createChild, num, str } from "./childProc";
import { log } from "./log";
import { settings } from "./settings";
import { errorText } from "./util";

/**
 * 调试日志本地服务的首选端口：被占用时 helper 往后试 9 个，再不行由系统分配，
 * 实际地址写进数据目录 logs/log-server.txt。
 *（44750–48500 一带在装了 VPN / 虚拟网卡的机器上可能整段被保留，避开它）
 */
const LOG_SERVER_PORT = 27821;
const logServerPort = signal<number | null>(null);
/** 调试日志本地服务的地址；没开（开关关闭、helper 没在跑、端口都被占）时为 null */
export const logServerUrl = () => (logServerPort() ? `http://127.0.0.1:${logServerPort()}` : null);

/** captured 事件带的上下文（见 helper/Helper.cs 协议注释） */
export interface CapturedInfo {
  /** helper 用 UI Automation 直接读到的选中文本；没有时文本在剪贴板里（helper 已发 Ctrl+C） */
  text?: string;
  title: string;
  /** 选中内容所在段落的原文（读不到、超时为空串）；句子提取在 src/context.ts 做 */
  paragraph: string;
  /** 取词前剪贴板里的文本（取词后写回）；没有文本时不给 */
  previous?: string;
  /** 鼠标屏幕坐标（物理像素）：划词弹窗定位用 */
  x?: number;
  y?: number;
}

let onCaptured: ((info: CapturedInfo) => void) | undefined;
export const setOnCaptured = (fn: (info: CapturedInfo) => void) => void (onCaptured = fn);

const helper = createChild({
  scope: "helper",
  exe: "helper.exe",
  url: helperUrl,
  args: () => {
    const s = settings();
    // 始终记录上下文（所在句子、窗口）：AI 用它选对词义，弹框与复习显示原句
    const args = ["--button", s.mouseButton, "--delay", String(s.longPressDelay), "--context", "1"];
    // 记录调试日志时 helper 顺带开本地只读 HTTP 服务，排查时直接请求日志
    return s.debugLog ? [...args, "--log-port", String(LOG_SERVER_PORT)] : args;
  },
  onDown: () => logServerPort.set(null),
  onEvent: (evt) => {
    if (evt.event === "log-server" && evt.ok === true && num(evt.port)) logServerPort.set(num(evt.port)!);
    if (evt.event === "captured")
      onCaptured?.({
        text: str(evt.text),
        title: str(evt.title) ?? "",
        paragraph: str(evt.paragraph) ?? "",
        previous: str(evt.previous),
        x: num(evt.x),
        y: num(evt.y),
      });
  },
});
export const focusAppWindow = helper.focus;

const ICONS_KEY = "icons:refreshedVersion";
/**
 * 版本变化后的第一次启动（在线升级、安装器覆盖都算）：让 helper 通知任务栏、开始菜单和桌面
 * 丢掉旧图标缓存。成功才记下版本，失败下次启动再试；暂停取词时也照常执行。
 */
export async function refreshIconsAfterUpdate(): Promise<void> {
  const version = appInfo().version;
  if (!version) return;
  try {
    if ((await Storage.getItem(ICONS_KEY)) === version) return;
    const r = await helper.runOnce(["--refresh-icons"], 15_000);
    if (r.code !== 0) throw new Error(r.stdout.trim() || `exit ${r.code}`);
    await Storage.setItem(ICONS_KEY, version);
    log("helper", "icons-refreshed", { version, result: r.stdout.trim() });
  } catch (e) {
    log("helper", "icons-refresh-failed", { version, error: errorText(e) });
  }
}

/** 暂停取词（托盘菜单，本次运行有效） */
const paused = signal(false);
export const capturePaused = () => paused();
export const setCapturePaused = (next: boolean) => paused.set(next);

/** 取词相关设置变化时重启 helper；暂停时停掉钩子。只依赖取词相关字段，换主题不会重启它 */
export function watchHelperSettings() {
  const key = computed(() => {
    const s = settings();
    return paused() ? "paused" : [s.mouseButton, s.longPressDelay, s.debugLog].join("|");
  });
  effect(() => {
    if (key() === "paused") return log("helper", "paused");
    helper.start();
    return helper.stop;
  });
}
