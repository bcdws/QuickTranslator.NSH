// 调试日志（埋点）：排查取词、弹框、查询、AI 请求的问题，正式版也能用。
//
// - 始终在内存里保留最近 RING_SIZE 条记录；设置「记录调试日志」打开后写到数据目录
//   logs/debug-YYYY-MM-DD.log（每天一个文件，保留 KEEP_DAYS 天，单个文件最多 MAX_FILE_BYTES）。
//   打开开关时内存里最近的记录也一并写进去：出了问题再打开，也能看到出问题之前发生了什么。
// - 隐私：查询的文字、剪贴板内容只记长度与类型（textInfo），不记原文；不记任何密钥。
// - NSH 的 fs 没有追加写入：当天的内容留在内存里，攒一小会儿整文件写一次。
//
// 用法：log("lookup", "run", { gen: 3, providers: "youdao,ai" })
//   → 2026-12-01 15:20:01.123 #k3f9 [lookup] run gen=3 providers=youdao,ai
import { readdir, readFile, unlink, writeFile, mkdir } from "fs/promises";

export type LogScope = "app" | "helper" | "shot" | "popup" | "lookup" | "ai" | "settings";
export type LogData = Record<string, string | number | boolean | null | undefined>;

const RING_SIZE = 500;
const KEEP_DAYS = 7;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const FLUSH_MS = 1000;
const LOG_DIR = "logs";

let enabled = false;
const ring: string[] = [];
/** 当天文件的内容（打开开关后才有）与对应的日期 */
let fileDay = "";
let fileText = "";
let fileTruncated = false;
let dirty = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> = Promise.resolve();

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
function dayOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function stamp(d: Date): string {
  return `${dayOf(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** 值写成一段：字符串含空白或引号时加引号，过长截断，换行写成 \n */
export function formatValue(v: LogData[string]): string {
  if (v === undefined || v === null) return "-";
  if (typeof v !== "string") return String(v);
  const s = v.length > 300 ? `${v.slice(0, 300)}…(${v.length})` : v;
  return /[\s"=]/.test(s) || s === "" ? JSON.stringify(s) : s;
}

/**
 * 这次运行的程序实例的短 id，每行都带上（#a1b2）：开发时热重载可能留下旧实例同时在跑，
 * 日志里出现两个不同的 id 就是这种情况。
 */
export const INSTANCE = Math.random().toString(36).slice(2, 6);

export function formatLine(when: Date, scope: LogScope, event: string, data?: LogData): string {
  const fields = data
    ? Object.entries(data)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}=${formatValue(v)}`)
    : [];
  return [stamp(when), `#${INSTANCE}`, `[${scope}]`, event, ...fields].join(" ");
}

/** 记一条。始终进内存；打开开关时同时写文件、打到控制台 */
export function log(scope: LogScope, event: string, data?: LogData): void {
  const now = new Date();
  const line = formatLine(now, scope, event, data);
  ring.push(line);
  if (ring.length > RING_SIZE) ring.splice(0, ring.length - RING_SIZE);
  if (!enabled) return;
  console.log(line);
  appendToFile(now, line);
}

/** 记一个错误：消息 + 精简调用栈 */
export function logError(scope: LogScope, event: string, error: unknown, data?: LogData): void {
  const e = error as Error;
  log(scope, event, { ...data, error: String(e?.message ?? error), stack: shortStack(e?.stack) });
}

/** 当前调用栈（去掉 log 自己那几层），排查「谁调用了这里」 */
export function stackHere(): string {
  return shortStack(new Error().stack, 1);
}

function shortStack(stack: string | undefined, skip = 0): string {
  if (!stack) return "";
  return stack
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("at "))
    .slice(skip, skip + 8)
    .map((l) => l.slice(3))
    .join(" < ");
}

/**
 * 文字的概况，代替原文写进日志：长度、行数、类型（单词 / 句子）、中文占比。
 * 不包含任何原文内容。
 */
export function textInfo(text: string | undefined | null): string {
  const t = text ?? "";
  if (!t) return "empty";
  const lines = t.split(/\r?\n/).length;
  const cjk = (t.match(/[㐀-鿿]/g) ?? []).length;
  const kind = /\s/.test(t.trim()) ? "text" : "word";
  return `${kind}/${t.length}ch${lines > 1 ? `/${lines}lines` : ""}${cjk ? `/cjk${Math.round((cjk / t.length) * 100)}%` : ""}`;
}

// ---------- 文件 ----------

function appendToFile(now: Date, line: string) {
  const day = dayOf(now);
  if (day !== fileDay) {
    fileDay = day;
    fileText = "";
    fileTruncated = false;
  }
  if (fileText.length + line.length > MAX_FILE_BYTES) {
    if (!fileTruncated) {
      fileText += `${stamp(now)} [app] log-full max=${MAX_FILE_BYTES}\n`;
      fileTruncated = true;
    }
    return;
  }
  fileText += line + "\n";
  scheduleFlush();
}

function scheduleFlush() {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushLog();
  }, FLUSH_MS);
}

/** 把当天的内容写盘（退出前也调一次） */
export function flushLog(): Promise<void> {
  if (!dirty || !fileDay) return writing;
  dirty = false;
  const path = `${LOG_DIR}/debug-${fileDay}.log`;
  const text = fileText;
  writing = writing
    .then(() => mkdir(LOG_DIR, { recursive: true }).catch(() => {}))
    .then(() => writeFile(path, text))
    .catch(() => {});
  return writing;
}

async function pruneOldFiles(now: Date) {
  const cutoff = dayOf(new Date(now.getTime() - KEEP_DAYS * 86_400_000));
  const names = await readdir(LOG_DIR).catch(() => [] as string[]);
  for (const name of names) {
    const m = /^debug-(\d{4}-\d{2}-\d{2})\.log$/.exec(name);
    if (m && m[1] < cutoff) await unlink(`${LOG_DIR}/${name}`).catch(() => {});
  }
}

/**
 * 打开 / 关闭写文件。打开时接上当天已有的文件，并把内存里最近的记录写进去
 *（已经在文件里的不重复写）。
 */
export async function setDebugLogging(on: boolean): Promise<void> {
  if (on === enabled) return;
  if (!on) {
    log("settings", "debug-log", { on: false });
    await flushLog();
    enabled = false;
    return;
  }
  const now = new Date();
  fileDay = dayOf(now);
  fileTruncated = false;
  const existing = await readFile(`${LOG_DIR}/debug-${fileDay}.log`, "utf8").catch(() => "");
  const merged = mergeRecent(existing, ring, fileDay);
  fileText = merged.text;
  enabled = true;
  dirty = true;
  log("settings", "debug-log", { on: true, recent: merged.added });
  void pruneOldFiles(now);
}

/** 当天已有的文件内容接上内存里最近的记录：只要当天的，已经在文件里的不重复 */
export function mergeRecent(existing: string, recent: string[], day: string): { text: string; added: number } {
  let text = existing && !existing.endsWith("\n") ? existing + "\n" : existing;
  const add = recent.filter((l) => l.startsWith(day) && !text.includes(l));
  if (add.length) text += add.join("\n") + "\n";
  return { text, added: add.length };
}

export function debugLogging(): boolean {
  return enabled;
}

/** 内存里最近的记录（测试与「复制最近日志」用） */
export function recentLog(): string[] {
  return [...ring];
}
