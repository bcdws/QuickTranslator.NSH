// 截图助手 shot.exe（截图翻译 / 滚动截图 / 标注 / 贴图，见 helper/shot/Program.cs）。进程管理见 childProc.ts。
// 和取词 helper 分开：「暂停取词」不影响截图，贴图窗口也不会因为改了取词设置而消失。
// 本地 OCR 的模型与运行库（helper/ocr/，helper/build.ps1 下载）写到 ${dataDir}/ocr/，shot.exe 从 exe 旁边加载。
// 全局快捷键由 shot.exe 自己注册：收到快捷键的进程才有权把截图界面切到最前面。
import { run } from "process";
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
import { assetBytes, createChild, num, str } from "./childProc";
import { log } from "./log";
import { settings, updateSettings } from "./settings";
import { dataDir, errorText } from "./util";

export interface ShotResult {
  /** 识别出文字之后的动作：translate = 打开查词弹框；ocr = 复制文字 */
  action: "translate" | "ocr";
  /** 截图在数据目录里的相对路径（AI 识图时读它） */
  image: string;
  /** 本地 OCR 的结果；设置为 AI 识图时没有（很长的滚动截图除外，一律本地识别） */
  text?: string;
  /** 本地 OCR 失败的原因 */
  ocrError?: string;
  /** 截图区域，屏幕物理像素 */
  x: number;
  y: number;
  w: number;
  h: number;
}

let onResult: ((r: ShotResult) => void) | undefined;
export const setOnShotResult = (fn: (r: ShotResult) => void) => void (onResult = fn);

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

const shot = createChild({
  scope: "shot",
  exe: "shot.exe",
  url: shotUrl,
  args: () => ["--hotkey", shotHotkey.active(), "--ocr", settings().shot.ocr, "--theme", settings().theme],
  // OCR 文件写不了不影响截图本身：识别时 shot.exe 会报 ocr-model-missing
  prepare: () => ensureOcrFiles().catch((e: unknown) => log("shot", "ocr-files-failed", { error: errorText(e) })),
  onDown: () => shotHotkey.disconnected(),
  onEvent: (evt) => {
    if (evt.event === "hotkey") shotHotkey.receive(evt);
    if (evt.event === "result" && (evt.action === "translate" || evt.action === "ocr"))
      onResult?.({
        action: evt.action,
        image: str(evt.image) ?? "",
        text: str(evt.text),
        ocrError: str(evt.ocrError),
        x: num(evt.x) ?? 0,
        y: num(evt.y) ?? 0,
        w: num(evt.w) ?? 0,
        h: num(evt.h) ?? 0,
      });
  },
});

export const shotHotkey = createHotkeyRegistration(
  () => settings().shot.hotkey,
  (hotkey) => updateSettings((s) => ({ ...s, shot: { ...s.shot, hotkey } })),
  () => shot.running()
);

/** 开始截图（托盘菜单）；快捷键由 shot.exe 直接处理，不经过这里 */
export function startShot() {
  if (!shot.send("shot")) log("shot", "start-skipped", { reason: "not-running" });
}
export const focusFromShot = shot.focus;

/** 启动截图助手；快捷键、OCR 方式、主题变化时发 config 命令即时生效（不重启进程，贴图窗口不受影响） */
export function watchShotSettings() {
  shot.start();
  const config = computed(
    () => `config hotkey=${shotHotkey.active()} ocr=${settings().shot.ocr} theme=${settings().theme} request=${shotHotkey.request()}`
  );
  let first = true;
  effect(() => {
    const line = config();
    if (!first && !shot.send(line)) shot.start();
    first = false;
  });
}

// ---------- 本地 OCR 文件 ----------

/** 模型或运行库换版本时改这个，已安装的程序启动时会重新写一遍 ocr/ */
const OCR_FILES_VERSION = "pp-ocrv5-mobile+onnxruntime-1.31.1";
const OCR_FILES: Record<string, string> = {
  "onnxruntime.dll": ortUrl,
  "msvcp140.dll": msvcpUrl,
  "msvcp140_1.dll": msvcp1Url,
  "vcruntime140.dll": vcrtUrl,
  "vcruntime140_1.dll": vcrt1Url,
  "det.onnx": detUrl,
  "rec.onnx": recUrl,
  "dict.txt": dictUrl,
};
/** fs.writeFile 一次最多写 8MB：大文件分块写成 .partN，再用 copy /b 拼起来 */
const WRITE_CHUNK = 6 * 1024 * 1024;

async function writeOcrFile(name: string, bytes: Uint8Array): Promise<void> {
  if (bytes.length <= WRITE_CHUNK) return writeFile(`ocr/${name}`, bytes);
  const parts: string[] = [];
  try {
    for (let at = 0; at < bytes.length; at += WRITE_CHUNK) {
      parts.push(`${name}.part${parts.length}`);
      await writeFile(`ocr/${parts.at(-1)}`, bytes.subarray(at, at + WRITE_CHUNK));
    }
    const cwd = dataDir() ? `${dataDir()}\\ocr` : "ocr";
    const r = await run("cmd.exe", ["/d", "/c", "copy", "/b", "/y", parts.join("+"), name], { cwd, timeoutMs: 30000 });
    const { size } = await stat(`ocr/${name}`);
    if (size !== bytes.length) throw new Error(`copy ${name}: ${size} != ${bytes.length} (exit ${r.code})`);
  } finally {
    for (const part of parts) await unlink(`ocr/${part}`).catch(() => {});
  }
}

/** 约 40MB，只在第一次运行或换版本时写；version.txt 最后写，写到一半中断下次会重写 */
async function ensureOcrFiles(): Promise<void> {
  try {
    if ((await readFile("ocr/version.txt", "utf8")).trim() === OCR_FILES_VERSION) {
      await Promise.all(Object.keys(OCR_FILES).map((name) => stat(`ocr/${name}`)));
      return;
    }
  } catch {
    /* 没有或不全：重写 */
  }
  const started = Date.now();
  await mkdir("ocr", { recursive: true });
  for (const [name, url] of Object.entries(OCR_FILES)) {
    const bytes = await assetBytes(url);
    await shot.overwrite(name, () => writeOcrFile(name, bytes));
  }
  await writeFile("ocr/version.txt", OCR_FILES_VERSION);
  log("shot", "ocr-files-written", { version: OCR_FILES_VERSION, ms: Date.now() - started });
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
