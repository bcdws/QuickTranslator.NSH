// 各模块共用的小工具：错误文字、本地日期、数据目录里的 JSON 文件。
import process from "process";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";

export const errorText = (e: unknown) => String((e as Error)?.message ?? e);

/** 文件不存在。NSH 的文件系统替身可能只保留原始错误消息，没有 code */
export const isNotFound = (e: unknown) =>
  (e as { code?: unknown } | null)?.code === "ENOENT" || /^(ENOENT\b|no such file or directory\b)/i.test(errorText(e));

export const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** 本地日期 yyyy-MM-dd */
export function localDay(at: number | Date = Date.now()): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 本地时间 yyyy-MM-dd HH:mm */
export function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${localDay(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const dataDir = () => process.dataDir ?? "";
export const dataFile = (name: string) => (dataDir() ? join(dataDir(), name) : null);

export async function writeDataFile(path: string, text: string): Promise<void> {
  await mkdir(dataDir(), { recursive: true });
  await writeFile(path, text);
}

/** 连续调用合并成最后一次；cancel 取消还没执行的 */
export function debounce(fn: () => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  return Object.assign(
    () => {
      cancel();
      timer = setTimeout(fn, ms);
    },
    { cancel }
  );
}
