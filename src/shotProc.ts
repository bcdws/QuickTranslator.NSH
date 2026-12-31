// 截图助手 shot.exe 的进程管理（截图翻译 / 滚动截图 / 标注 / 贴图，交互参照 PixPin，见 helper/shot/Program.cs）。
// 和取词 helper 分开：「暂停取词」不影响截图，贴图窗口也不会因为改了取词设置而消失。
// 链路与 helperProc 相同：asset:/ 里的 exe 写到 ${dataDir}/shot.exe，cmd.exe /c 启动（cwd = dataDir）。
// 协议：stdout 每行一个 JSON 事件；stdin 写命令（shot / config hotkey=.. ocr=.. theme=.. / focus <标题> / quit）。
// 本地 OCR 的模型与运行库（helper/ocr/，helper/build.ps1 下载）写到 ${dataDir}/ocr/，shot.exe 从 exe 旁边的 ocr 加载。
// 全局快捷键由 shot.exe 自己注册（RegisterHotKey）：收到快捷键的进程才有权把截图界面切到最前面。
import { spawn, run, type ChildProcess } from "process";
import { mkdir, readFile, stat, unlink, writeFile } from "fs/promises";
import { batch, computed, effect, signal } from "nsh";
import shotUrl from "../helper/shot.exe?url";
import ortUrl from "../helper/ocr/onnxruntime.dll?url";
import msvcpUrl from "../helper/ocr/msvcp140.dll?url";
import msvcp1Url from "../helper/ocr/msvcp140_1.dll?url";
import vcrtUrl from "../helper/ocr/vcruntime140.dll?url";
import vcrt1Url from "../helper/ocr/vcruntime140_1.dll?url";
import detUrl from "../helper/ocr/det.onnx?url";
import recUrl from "../helper/ocr/rec.onnx?url";
import dictUrl from "../helper/ocr/dict.txt?url";
import { dataDir, settings, updateSettings } from "./settings";
import { log, textInfo } from "./log";

/** 截图里识别出文字之后的动作：translate = 打开查词弹框；ocr = 复制文字 */
export type ShotAction = "translate" | "ocr";

export interface ShotResult {
  action: ShotAction;
  /** 截图在数据目录里的相对路径（AI 识图时读它） */
  image: string;
  /** 本地 OCR（PP-OCRv5）的结果；设置为 AI 识图时没有（很长的滚动截图除外，一律本地识别） */
  text?: string;
  /** 本地 OCR 失败的原因（如系统没装 OCR 语言包） */
  ocrError?: string;
  /** 截图区域，屏幕物理像素 */
  x: number;
  y: number;
  w: number;
  h: number;
}

let current: ChildProcess | null = null;
let startSeq = 0;
let startChain: Promise<void> = Promise.resolve();
let crashTimes: number[] = [];
let onResult: ((r: ShotResult) => void) | null = null;

export function setShotCallbacks(handlers: { onResult?: (r: ShotResult) => void }) {
  onResult = handlers.onResult ?? onResult;
}

function send(line: string): boolean {
  if (!current) return false;
  try {
    current.write(line + "\n");
    return true;
  } catch (e) {
    log("shot", "write-failed", { error: String((e as Error)?.message ?? e) });
    return false;
  }
}

/** 开始截图（托盘菜单等）；快捷键由 shot.exe 直接处理，不经过这里 */
export function startShot() {
  if (!send("shot")) log("shot", "start-skipped", { reason: "not-running" });
}

/** 截图翻译的弹框打开后，让 shot.exe 把它切到前台（截图界面刚关，它还有前台权限） */
export function focusFromShot(title: string) {
  send(`focus ${encodeURIComponent(title)}`);
}

// 录制时暂时注销原键。尝试注册新键期间只改变助手的配置，收到同一次请求的成功回执才保存。
interface HotkeyCheck {
  hotkey: string;
  request: number;
  timer: ReturnType<typeof setTimeout>;
  done: (error: string) => void;
}
export function createHotkeyRegistration(saved: () => string, commit: (key: string) => void, ready: () => boolean) {
  const state = signal<"idle" | "recording" | HotkeyCheck>("idle");
  const available = signal<boolean | null>(null);
  let nextRequest = 0;
  const pending = () => {
    const current = state();
    return typeof current === "object" ? current : null;
  };
  const recording = () => state() !== "idle";
  const active = () => pending()?.hotkey ?? (recording() ? "none" : saved());
  const begin = () => {
    if (!recording()) state.set("recording");
  };
  const cancel = () => {
    const check = pending();
    if (check) clearTimeout(check.timer);
    state.set("idle");
  };
  function finish(check: HotkeyCheck, error: string) {
    if (pending() !== check) return;
    batch(() => {
      if (!error) {
        available.set(true);
        if (saved() !== check.hotkey) commit(check.hotkey);
      }
      cancel();
    });
    check.done(error);
  }
  function register(hotkey: string, done: (error: string) => void) {
    if (state() !== "recording") return;
    if (!ready()) {
      cancel();
      return done("截图助手尚未就绪，请稍后再试。");
    }
    const check: HotkeyCheck = {
      hotkey, request: ++nextRequest,
      timer: setTimeout(() => finish(check, "截图助手未响应，请重试。"), 3000),
      done,
    };
    state.set(check);
  }
  function receive(evt: Record<string, unknown>) {
    if (evt.request) {
      const check = pending();
      if (check && evt.request === check.request && evt.hotkey === check.hotkey) {
        finish(check, evt.ok === true ? "" : "这个快捷键被占用或无法注册，请换一个。");
      }
    } else if (evt.hotkey === saved() && !recording()) {
      available.set(evt.hotkey === "none" ? null : evt.ok === true);
    }
  }
  function disconnected() {
    available.set(null);
    const check = pending();
    if (check) finish(check, "截图助手已断开，请稍后再试。");
  }
  return {
    begin, cancel, register, receive, disconnected, recording, active,
    available: () => available(), request: () => pending()?.request ?? 0,
  };
}

export const shotHotkey = createHotkeyRegistration(
  () => settings().shot.hotkey,
  (hotkey) => updateSettings((s) => ({ ...s, shot: { ...s.shot, hotkey } })),
  () => !!current
);

function configLine() {
  return `config hotkey=${shotHotkey.active()} ocr=${settings().shot.ocr} theme=${settings().theme} request=${shotHotkey.request()}`;
}

function logEvent(evt: Record<string, unknown>) {
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  switch (evt.event) {
    case "hotkey":
      log("shot", "hotkey", { ok: evt.ok === true, hotkey: str(evt.hotkey) });
      break;
    case "shot":
      log("shot", String(evt.state ?? "shot"), { action: str(evt.action), w: num(evt.w), h: num(evt.h) });
      break;
    case "result":
      log("shot", "result", {
        action: str(evt.action),
        text: str(evt.text) !== undefined ? textInfo(str(evt.text)) : undefined,
        ocrError: str(evt.ocrError),
        ms: num(evt.ms),
      });
      break;
    case "error":
      log("shot", "error", { message: str(evt.message), stack: str(evt.stack) });
      break;
    default:
      log("shot", String(evt.event ?? "unknown"));
  }
}

async function ensureBinary(): Promise<void> {
  const res = await fetch(shotUrl);
  if (!res.ok) throw new Error(`fetch shot asset failed: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  try {
    const existing = await readFile("shot.exe");
    if (existing.length === bytes.length && existing.every((b, i) => b === bytes[i])) return;
  } catch {
    /* 不存在：写盘 */
  }
  try {
    await writeFile("shot.exe", bytes);
  } catch (e) {
    // 旧进程还占着文件（升级后第一次启动）：清掉再写
    log("shot", "write-binary-failed", { error: String((e as Error)?.message ?? e) });
    await run("cmd.exe", ["/c", "taskkill", "/IM", "shot.exe", "/F"], { timeoutMs: 8000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    await writeFile("shot.exe", bytes);
  }
}

// ---------- 本地 OCR 文件 ----------

/** 模型或运行库换版本时改这个，已安装的程序启动时会重新写一遍 ocr/ */
export const OCR_FILES_VERSION = "pp-ocrv5-mobile+onnxruntime-1.31.1";
const OCR_FILES: [name: string, url: string][] = [
  ["onnxruntime.dll", ortUrl],
  ["msvcp140.dll", msvcpUrl],
  ["msvcp140_1.dll", msvcp1Url],
  ["vcruntime140.dll", vcrtUrl],
  ["vcruntime140_1.dll", vcrt1Url],
  ["det.onnx", detUrl],
  ["rec.onnx", recUrl],
  ["dict.txt", dictUrl],
];

/** fs.writeFile 一次最多写 8MB：大文件分块写成 .partN，再用 copy /b 拼起来 */
const WRITE_CHUNK = 6 * 1024 * 1024;
function chunkRanges(size: number, chunk = WRITE_CHUNK): [number, number][] {
  const ranges: [number, number][] = [];
  for (let start = 0; start < size; start += chunk) ranges.push([start, Math.min(size, start + chunk)]);
  return ranges.length ? ranges : [[0, 0]];
}

async function writeLargeFile(dir: string, name: string, bytes: Uint8Array): Promise<void> {
  const ranges = chunkRanges(bytes.length);
  if (ranges.length === 1) return writeFile(`${dir}/${name}`, bytes);
  const parts = ranges.map((_, i) => `${name}.part${i}`);
  for (let i = 0; i < ranges.length; i++) await writeFile(`${dir}/${parts[i]}`, bytes.subarray(ranges[i][0], ranges[i][1]));
  try {
    const r = await run("cmd.exe", ["/d", "/c", "copy", "/b", "/y", parts.join("+"), name], { cwd: dataDir() ? `${dataDir()}\\${dir}` : dir, timeoutMs: 30000 });
    const size = (await stat(`${dir}/${name}`)).size;
    if (size !== bytes.length) throw new Error(`copy ${name}: ${size} != ${bytes.length} (exit ${r.code})`);
  } finally {
    for (const part of parts) await unlink(`${dir}/${part}`).catch(() => {});
  }
}

/** 约 40MB，只在第一次运行或换版本时写；version.txt 最后写，写到一半中断下次会重写 */
async function ensureOcrFiles(): Promise<void> {
  try {
    if ((await readFile("ocr/version.txt", "utf8")).trim() === OCR_FILES_VERSION) {
      await Promise.all(OCR_FILES.map(([name]) => stat(`ocr/${name}`)));
      return;
    }
  } catch {
    /* 没有或不全：重写 */
  }
  const started = Date.now();
  await mkdir("ocr", { recursive: true });
  for (const [name, url] of OCR_FILES) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`fetch ${name} failed: ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    try {
      await writeLargeFile("ocr", name, bytes);
    } catch (e) {
      // 旧的 shot.exe 还加载着 onnxruntime.dll（升级后第一次启动）：清掉再写
      log("shot", "write-ocr-failed", { name, error: String((e as Error)?.message ?? e) });
      await run("cmd.exe", ["/c", "taskkill", "/IM", "shot.exe", "/F"], { timeoutMs: 8000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 400));
      await writeLargeFile("ocr", name, bytes);
    }
  }
  await writeFile("ocr/version.txt", OCR_FILES_VERSION);
  log("shot", "ocr-files-written", { version: OCR_FILES_VERSION, ms: Date.now() - started });
}

function stopShotProcess() {
  if (!current) return;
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

function startShotProcess() {
  stopShotProcess();
  const seq = ++startSeq;
  startChain = startChain
    .catch(() => {})
    .then(async () => {
      await ensureBinary();
      // OCR 文件写不了不影响截图本身：识别时 shot.exe 会报 ocr-model-missing
      await ensureOcrFiles().catch((e: unknown) => log("shot", "ocr-files-failed", { error: String((e as Error)?.message ?? e) }));
      if (seq !== startSeq) return;
      const s = settings().shot;
      const hotkey = shotHotkey.active();
      const child = spawn("cmd.exe", ["/c", "shot.exe", "--hotkey", hotkey, "--ocr", s.ocr, "--theme", settings().theme], { lines: true, stdin: "pipe" });
      current = child;
      child.on("stdout", (line: string) => {
        if (current !== child) return;
        const text = line.trim();
        if (!text) return;
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(text) as Record<string, unknown>;
        } catch {
          log("shot", "stdout-non-json", { length: text.length });
          return;
        }
        logEvent(evt);
        if (evt.event === "hotkey") shotHotkey.receive(evt);
        if (evt.event === "result" && (evt.action === "translate" || evt.action === "ocr")) {
          const n = (v: unknown) => (typeof v === "number" ? v : 0);
          onResult?.({
            action: evt.action,
            image: typeof evt.image === "string" ? evt.image : "",
            text: typeof evt.text === "string" ? evt.text : undefined,
            ocrError: typeof evt.ocrError === "string" ? evt.ocrError : undefined,
            x: n(evt.x),
            y: n(evt.y),
            w: n(evt.w),
            h: n(evt.h),
          });
        }
      });
      child.on("stderr", (line: string) => {
        if (line.trim()) log("shot", "stderr", { line: line.trim() });
      });
      child.on("exit", () => {
        if (current !== child) return;
        current = null;
        shotHotkey.disconnected();
        // 意外退出：1 分钟内最多自动重启 5 次
        const now = Date.now();
        crashTimes = crashTimes.filter((t) => now - t < 60_000);
        crashTimes.push(now);
        if (crashTimes.length > 5) return log("shot", "give-up", { crashesInMinute: crashTimes.length });
        log("shot", "exit", { expected: false, restartInMs: 1000 });
        setTimeout(() => {
          if (seq === startSeq && !current) startShotProcess();
        }, 1000);
      });
      log("shot", "started", { seq, hotkey, ocr: s.ocr });
    })
    .catch((e: unknown) => {
      if (seq === startSeq) log("shot", "start-failed", { error: String((e as Error)?.message ?? e) });
    });
}

/**
 * 启动截图助手；快捷键、OCR 方式、主题变化时发 config 命令即时生效（不重启进程，贴图窗口不受影响）。
 */
export function watchShotSettings() {
  startShotProcess();
  const config = computed(() => configLine());
  let first = true;
  effect(() => {
    const line = config();
    if (first) {
      first = false;
      return;
    }
    if (!send(line)) {
      shotHotkey.disconnected();
      startShotProcess();
    }
  });
}

// ---------- AI 识图 ----------

/** 让模型把截图里的文字原样抄出来（不翻译），再走正常的查词 / 翻译 */
export const AI_OCR_PROMPT =
  "You are an OCR engine. Transcribe all text in the image exactly as written, in reading order. " +
  "Keep paragraphs separated by a blank line and join lines that belong to the same paragraph. " +
  "Do not translate, explain, or describe the image. Reply with the text only; reply with nothing if there is no text.";

export async function readShotImage(path: string): Promise<string> {
  const bytes = await readFile(path);
  return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
}
