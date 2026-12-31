// 鼠标取词 helper 进程管理。
// 链路（对齐旧版 Bootstrapper.cs 的鼠标钩子行为）：
//   import helperUrl from "../helper/helper.exe?url"   → asset:/ URI（打包后随安装目录）
//   fetch(helperUrl) → ArrayBuffer                     → asset: fetch 白名单永远放行（access.rs）
//   fs/promises 写 ${dataDir}/helper.exe               → fs.write ${dataDir} 已授权（9.7KB << 8MiB）
//   spawn("cmd.exe", ["/c", "helper.exe", ...])        → execute 白名单 ["cmd.exe"]（裸名走宿主 PATH）；
//                                                          cwd 默认 = dataDir（免授权），cmd 相对路径解析
// stdout 行协议：{"event":"captured"} → 触发划词弹窗；stdin 收 "quit" 行退出。
//
// 单实例保证（修复「所有键位都能唤起」）：
//   - helper.exe 内部有系统互斥体（Local\QuickTranslator.Helper.SingleInstance），后起者立即退出；
//   - TS 侧：写盘前先比对现有文件内容（相同则跳过，避免撞旧进程的文件锁 os error 32）；
//   - 启动串行化：上一次启动流程（含写盘）完成前不再并发起第二个；
//   - 启动失败兜底：taskkill 清掉一切残留 helper.exe 后重试一次（旧进程钩子是错键位的根源）。
import { spawn, run, type ChildProcess } from "process";
import { writeFile, readFile } from "fs/promises";
import { appInfo, computed, effect, signal, Storage, untracked } from "nsh";
import { settings, type MouseButtonName } from "./settings";
import helperUrl from "../helper/helper.exe?url";
import { log, textInfo } from "./log";

const BUTTON_NAMES: Record<MouseButtonName, string> = {
  left: "left",
  right: "right",
  middle: "middle",
  x1: "x1",
  x2: "x2",
};

let current: ChildProcess | null = null;
let startSeq = 0; // 防旧进程的迟到 stdout 误触发
let startChain: Promise<void> = Promise.resolve(); // 启动串行化：同一时刻只有一次（停止→写盘→起进程）
let crashTimes: number[] = []; // 最近的意外退出时间（自动重启限流）

/**
 * 调试日志本地服务的首选端口：被占用时 helper 往后试 9 个，再不行由系统分配，
 * 实际地址写进数据目录 logs/log-server.txt。
 *（44750–48500 一带在装了 VPN / 虚拟网卡的机器上可能整段被保留，避开它）
 */
export const LOG_SERVER_PORT = 27821;
const logServerPort = signal<number | null>(null);
/** 调试日志本地服务的地址；没开（开关关闭、helper 没在跑、端口都被占）时为 null */
export function logServerUrl(): string | null {
  const port = logServerPort();
  return port ? `http://127.0.0.1:${port}` : null;
}
let onCaptured:((info: CapturedInfo) => void) | null = null;

// helper captured 事件携带的上下文（见 helper/Helper.cs 协议注释）
export interface CapturedInfo {
  /** helper 用 UI Automation 直接读到的选中文本；没有时文本在剪贴板里（helper 已发 Ctrl+C） */
  text?: string;
  title: string;
  /** 选中内容所在段落的原文（UIA 读不到/超时为空串）；句子提取在 src/context.ts 做 */
  paragraph: string;
  /** 取词前剪贴板里的文本（取词后写回，旧版「取词后自动恢复原来的剪贴板内容」）；没有文本时不给 */
  previous?: string;
  /** 鼠标屏幕坐标（物理像素）：划词弹窗定位用 */
  x?: number;
  y?: number;
}

export function setHelperCallbacks(handlers: { onCaptured?: (info: CapturedInfo) => void }) {
  onCaptured = handlers.onCaptured ?? onCaptured;
}

/**
 * helper 的 stdout 事件写进调试日志：只记事件类型、来源、长度、耗时等，
 * 不记取到的文字、所在段落、窗口标题和剪贴板内容。
 */
function logHelperEvent(evt: Record<string, unknown>) {
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  switch (evt.event) {
    case "captured":
      log("helper", "captured", {
        source: str(evt.source),
        text: str(evt.text) !== undefined ? textInfo(str(evt.text)) : "clipboard",
        paragraph: textInfo(str(evt.paragraph)),
        previous: str(evt.previous) !== undefined ? textInfo(str(evt.previous)) : undefined,
      });
      break;
    case "skipped":
      log("helper", "skipped", { reason: str(evt.reason) });
      break;
    case "focus":
      log("helper", "focus", { ok: evt.ok === true, found: evt.found === true, ms: num(evt.ms) });
      break;
    case "log-server":
      if (evt.ok === true && typeof evt.port === "number") logServerPort.set(evt.port);
      log("helper", "log-server", { ok: evt.ok === true, port: num(evt.port), message: str(evt.message) });
      break;
    case "error":
      log("helper", "error", { message: str(evt.message), stack: str(evt.stack) });
      break;
    default:
      log("helper", String(evt.event ?? "unknown"));
  }
}

function stopHelper() {
  logServerPort.set(null);
  if (current) {
    const child = current;
    current = null;
    try {
      child.write("quit\n");
    } catch {
      /* 已退出 */
    }
    try {
      child.kill();
    } catch {
      /* 已退出 */
    }
    child.dispose();
  }
}

/** 写盘 helper.exe：内容一致时跳过（避免与旧进程的文件锁冲突 os error 32） */
async function ensureHelperBinary(): Promise<void> {
  // asset:/ 的 fetch 不查 network 白名单（access.rs allows_http 对 asset: 恒真）。
  const res = await fetch(helperUrl);
  if (!res.ok) throw new Error(`fetch helper asset failed: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());

  try {
    const existing = await readFile("helper.exe"); // 相对路径 → dataDir
    if (existing.length === bytes.length) {
      let same = true;
      for (let i = 0; i < bytes.length; i++) {
        if (existing[i] !== bytes[i]) {
          same = false;
          break;
        }
      }
      if (same) return; // 二进制没变（helper 版本未升级）：不碰文件，旧进程锁也无所谓
    }
  } catch {
    /* 文件不存在或读失败：走写盘 */
  }

  try {
    await writeFile("helper.exe", bytes); // 相对路径 → dataDir（nsh fs 语义：相对 = ${dataDir} 下）
  } catch (e) {
    // 写失败几乎总是旧 helper.exe 还没退干净（文件锁）。清残留后重试一次。
    log("helper", "write-binary-failed", { error: String((e as Error)?.message ?? e) });
    await killStrayHelpers();
    await new Promise((r) => setTimeout(r, 400)); // 给 OS 释放句柄一点时间
    await writeFile("helper.exe", bytes);
  }
}

/** 兜底：taskkill 强杀所有 helper.exe（execute 白名单 cmd.exe；正常路径不会走到这） */
async function killStrayHelpers(): Promise<void> {
  try {
    await run("cmd.exe", ["/c", "taskkill", "/IM", "helper.exe", "/F"], { timeoutMs: 8000 });
  } catch {
    /* 没有 helper 在跑（taskkill 退出码非 0）或超时：忽略 */
  }
}

function startHelper() {
  stopHelper();
  const seq = ++startSeq;
  // watchHelperSettings 已筛过需要重启的字段，避免再次订阅完整设置。
  const s = untracked(settings);
  const button = BUTTON_NAMES[s.mouseButton] ?? "middle";
  const delay = String(Math.max(100, Math.min(2000, s.longPressDelay)));

  // 串行化：等上一轮启动链（可能还在写盘）完成后再起。设置连续变化时每次都排队，
  // seq 过期的会自行短路。
  startChain = startChain
    .catch(() => {})
    .then(async () => {
      await ensureHelperBinary();
      if (seq !== startSeq) return; // 期间设置又变了：让最新的一次接管
      // 始终记录上下文（所在句子、窗口）：AI 用它选对词义，弹框与复习显示原句
      const args = ["/c", "helper.exe", "--button", button, "--delay", delay, "--context", "1"];
      // 记录调试日志时 helper 顺带开本地只读 HTTP 服务，排查时直接请求日志
      logServerPort.set(null);
      if (s.debugLog) args.push("--log-port", String(LOG_SERVER_PORT));
      const child = spawn("cmd.exe", args, {
        lines: true,
        stdin: "pipe",
      });
      current = child;
      child.on("stdout", (line: string) => {
        const text = line.trim();
        if (!text) return;
        try {
          const evt = JSON.parse(text) as { event?: string; message?: string } & Partial<CapturedInfo>;
          logHelperEvent(evt as Record<string, unknown>);
          if (evt.event === "captured")
            onCaptured?.({
              text: typeof evt.text === "string" ? evt.text : undefined,
              title: evt.title ?? "",
              paragraph: evt.paragraph ?? "",
              previous: typeof evt.previous === "string" ? evt.previous : undefined,
              x: typeof evt.x === "number" ? evt.x : undefined,
              y: typeof evt.y === "number" ? evt.y : undefined,
            });
        } catch {
          log("helper", "stdout-non-json", { length: text.length }); // cmd 回显等
        }
      });
      child.on("stderr", (line: string) => {
        if (line.trim()) log("helper", "stderr", { line: line.trim() });
      });
      child.on("exit", () => {
        if (current !== child) {
          log("helper", "exit", { expected: true, seq });
          return; // 我们自己停的（重启 / 暂停）
        }
        current = null;
        logServerPort.set(null);
        // 意外退出（崩溃）：钩子跟着没了，中键再也取不到词。自动重启，1 分钟内最多 5 次，防崩溃循环
        const now = Date.now();
        crashTimes = crashTimes.filter((t) => now - t < 60_000);
        crashTimes.push(now);
        if (crashTimes.length > 5) {
          log("helper", "give-up", { crashesInMinute: crashTimes.length });
          return;
        }
        log("helper", "exit", { expected: false, seq, restartInMs: 1000 });
        setTimeout(() => {
          if (seq === startSeq && !current && !paused()) startHelper();
        }, 1000);
      });
      log("helper", "started", { seq, button, delayMs: Number(delay) });
    })
    .catch((e: unknown) => {
      if (seq === startSeq) log("helper", "start-failed", { seq, error: String((e as Error)?.message ?? e) });
    });
}

/**
 * 让 helper 把刚打开的窗口切到前台。主程序在后台时 Windows 的前台锁常常不让它激活新窗口，
 * 划词弹框没拿到焦点，「点击外面关闭」和 Esc 就时灵时不灵；helper 能绕开前台锁。
 * helper 没在跑（暂停取词等）时什么也不做。
 */
export function focusAppWindow(title: string) {
  if (!current) {
    log("helper", "focus-skipped", { reason: "not-running" });
    return;
  }
  try {
    current.write(`focus ${encodeURIComponent(title)}\n`);
  } catch (e) {
    log("helper", "focus-write-failed", { error: String((e as Error)?.message ?? e) });
  }
}

// ---------- 更新后刷新图标缓存 ----------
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
    // 写盘与 helper 的启动共用一条串行链，避免同时写 helper.exe
    const ready = startChain.catch(() => {}).then(ensureHelperBinary);
    startChain = ready;
    await ready;
    const r = await run("cmd.exe", ["/c", "helper.exe", "--refresh-icons"], { timeoutMs: 15_000 });
    if (r.code !== 0) throw new Error(r.stdout.trim() || `exit ${r.code}`);
    await Storage.setItem(ICONS_KEY, version);
    log("helper", "icons-refreshed", { version, result: r.stdout.trim() });
  } catch (e) {
    log("helper", "icons-refresh-failed", { version, error: String((e as Error)?.message ?? e) });
  }
}

// ---------- 暂停取词（托盘菜单，本次运行有效，旧版 Tray.Pause） ----------
const paused = signal(false);
export const capturePaused = () => paused();
export function setCapturePaused(next: boolean) {
  paused.set(next);
}

// 取词相关设置变化时自动重启 helper（键位、延迟、排除程序即时生效）；暂停时停掉钩子
export function watchHelperSettings() {
  // 只依赖取词相关字段：computed 的值不变时不通知，主题等其他设置变化不会重启 helper
  const key = computed(() => {
    const s = settings();
    return [s.mouseButton, s.longPressDelay, s.debugLog, paused()].join("|");
  });
  effect(() => {
    void key();
    if (paused()) {
      stopHelper();
      log("helper", "paused");
      return;
    }
    startHelper();
    return () => stopHelper();
  });
}
