// 鼠标取词 helper 进程管理。
// 链路（对齐旧版 Bootstrapper.cs 的鼠标钩子行为）：
//   import helperUrl from "../helper/helper.exe?url"   → asset:/ URI（打包后随安装目录）
//   fetch(helperUrl) → ArrayBuffer                     → asset: fetch 白名单永远放行（access.rs）
//   fs/promises 写 ${dataDir}/helper.exe               → fs.write ${dataDir} 已授权（9.7KB << 8MiB）
//   spawn("cmd.exe", ["/c", "helper.exe", ...])        → execute 白名单 ["cmd.exe"]（裸名走宿主 PATH）；
//                                                          cwd 默认 = dataDir（免授权），cmd 相对路径解析
// stdout 行协议：{"event":"captured"} → 触发划词弹窗；stdin 收 "quit" 行退出。
import { spawn, type ChildProcess } from "process";
import { writeFile } from "fs/promises";
import { effect } from "nsh";
import { settings, type MouseButtonName } from "./settings";
import helperUrl from "../helper/helper.exe?url";

const BUTTON_NAMES: Record<MouseButtonName, string> = {
  left: "left",
  right: "right",
  middle: "middle",
  x1: "x1",
  x2: "x2",
};

let current: ChildProcess | null = null;
let startSeq = 0; // 防旧进程的迟到 stdout 误触发
let onCaptured: ((info: CapturedInfo) => void) | null = null;
let onStatus: ((line: string) => void) | null = null;

// helper captured 事件携带的上下文（见 helper/Helper.cs 协议注释）
export interface CapturedInfo {
  app: string;
  title: string;
  /** 选中内容所在段落的原文（UIA 读不到/超时为空串）；句子提取在 src/context.ts 做 */
  paragraph: string;
  /** 鼠标屏幕坐标（物理像素）：划词弹窗定位用 */
  x?: number;
  y?: number;
}

export function setHelperCallbacks(handlers: {
  onCaptured?: (info: CapturedInfo) => void;
  onStatus?: (line: string) => void;
}) {
  onCaptured = handlers.onCaptured ?? onCaptured;
  onStatus = handlers.onStatus ?? onStatus;
}

function stopHelper() {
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

async function ensureHelperBinary(): Promise<void> {
  // asset:/ 的 fetch 不查 network 白名单（access.rs allows_http 对 asset: 恒真）。
  const res = await fetch(helperUrl);
  if (!res.ok) throw new Error(`fetch helper asset failed: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  await writeFile("helper.exe", bytes); // 相对路径 → dataDir（nsh fs 语义：相对 = ${dataDir} 下）
}

function startHelper() {
  stopHelper();
  const seq = ++startSeq;
  const s = settings();
  const button = BUTTON_NAMES[s.mouseButton] ?? "middle";
  const delay = String(Math.max(100, Math.min(2000, s.longPressDelay)));

  ensureHelperBinary()
    .then(() => {
      if (seq !== startSeq) return; // 期间设置又变了：让最新的一次接管
      const child = spawn("cmd.exe", ["/c", "helper.exe", "--button", button, "--delay", delay], {
        lines: true,
        stdin: "pipe",
      });
      current = child;
      child.on("stdout", (line: string) => {
        const text = line.trim();
        if (!text) return;
        if (onStatus) onStatus(`[helper] ${text}`);
        try {
          const evt = JSON.parse(text) as { event?: string; message?: string } & Partial<CapturedInfo>;
          if (evt.event === "captured")
            onCaptured?.({
              app: evt.app ?? "",
              title: evt.title ?? "",
              paragraph: evt.paragraph ?? "",
              x: typeof evt.x === "number" ? evt.x : undefined,
              y: typeof evt.y === "number" ? evt.y : undefined,
            });
        } catch {
          /* 非 JSON 行（cmd 回显等）忽略 */
        }
      });
      child.on("stderr", (line: string) => {
        if (line.trim()) onStatus?.(`[helper:err] ${line.trim()}`);
      });
      child.on("exit", () => {
        if (current === child) current = null;
      });
      onStatus?.(`[helper] started (button=${button}, delay=${delay}ms)`);
    })
    .catch((e: unknown) => {
      onStatus?.(`[helper] 启动失败：${String((e as Error)?.message ?? e)}`);
    });
}

// 设置变化时自动重启 helper（button/delay 即时生效）
export function watchHelperSettings() {
  effect(() => {
    const button = settings().mouseButton;
    const delay = settings().longPressDelay;
    void button;
    void delay;
    startHelper();
    return () => stopHelper();
  });
}
