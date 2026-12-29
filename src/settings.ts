// settings.json 的共享内存状态与串行写入。兼容旧版本的校验、迁移只在读取时运行。
import { signal } from "nsh";
import process from "process";
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { DEFAULT_SETTINGS, readSettings, type ProviderKey, type Settings } from "./settings/schema";

export * from "./settings/schema";
export * from "./settings/hotkeys";
export * from "./settings/prompts";

export const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
export const dataDir = () => process.dataDir ?? "";
const settingsPath = () => dataDir() ? join(dataDir(), "settings.json") : null;
const firstRunFlag = signal(false);
export const isFirstRun = () => firstRunFlag();
export function dismissFirstRun() {
  firstRunFlag.set(false);
}

// 读取失败时不允许把默认设置写回。写入失败时保留内存中的改动，允许重试。
export const readError = signal("");
export const saveError = signal("");
export const recovering = signal(false);
let loaded = false;
let dirty = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveChain: Promise<void> = Promise.resolve();

const message = (error: unknown) => String((error as Error)?.message ?? error);
function isNotFound(error: unknown) {
  const code = (error as { code?: unknown })?.code;
  // NSH 的文件系统替身可能只保留原始错误消息，code 为宿主调用的错误码。
  return code === "ENOENT" || /^(ENOENT\b|no such file or directory\b)/i.test(message(error));
}

/** 首次运行创建默认文件。只有「文件不存在」可以走这个分支。 */
export async function loadSettings(): Promise<void> {
  if (loaded || recovering()) return;
  const path = settingsPath();
  if (!path) return;
  recovering.set(true);
  try {
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch (e) {
      if (!isNotFound(e)) {
        readError.set(`读取设置失败：${message(e)}`);
        return;
      }
      firstRunFlag.set(true);
      loaded = true;
      dirty = true;
      readError.set("");
      await flushSettings();
      return;
    }
    try {
      settings.set(readSettings(JSON.parse(text)));
      loaded = true;
      readError.set("");
    } catch {
      // JSON 异常可能带有文件片段，避免在界面或日志里暴露密钥。
      readError.set("设置文件格式有误，无法加载。");
    }
  } finally {
    recovering.set(false);
  }
}

/** 仅在用户明确选择重建后调用。无法安全移走原文件时，保持只读。 */
export async function rebuildSettings(): Promise<string | null> {
  const path = settingsPath();
  if (!path || !readError() || recovering()) return null;
  const backup = `${path}.${Date.now()}.bak`;
  recovering.set(true);
  try {
    await rename(path, backup);
    settings.set({ ...DEFAULT_SETTINGS });
    loaded = true;
    dirty = true;
    readError.set("");
    await flushSettings();
    return backup;
  } catch (e) {
    readError.set(`无法备份原设置，已停止重建：${message(e)}`);
    return null;
  } finally {
    recovering.set(false);
  }
}

/** 仅接受业务层已经校验的值。连续改动合并写入，持久化不会再次触发配置订阅。 */
export function updateSettings(fn: (s: Settings) => Settings): void {
  if (readError() || recovering()) return;
  const next = fn(settings());
  if (next === settings()) return;
  settings.set(next);
  dirty = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSettings(), 400);
}

/** 等待所有已排队的写入，失败时保留重试状态。退出和更新安装前也走这里。 */
export function flushSettings(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (!loaded || !dirty) return saveChain;
  const path = settingsPath();
  if (!path) {
    saveError.set("无法找到应用数据目录。");
    return saveChain;
  }
  const snapshot = settings();
  dirty = false;
  saveChain = saveChain.then(async () => {
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(snapshot, null, 2));
      saveError.set("");
    } catch (e) {
      if (settings() === snapshot) dirty = true;
      saveError.set(`保存设置失败：${message(e)}`);
    }
  });
  return saveChain;
}

/** 调整翻译源顺序：visible 是当前显示的那些源的新顺序，其余源保持原位 */
export function reorderProviders(visible: ProviderKey[]): void {
  updateSettings((s) => {
    const set = new Set(visible);
    const queue = [...visible];
    return { ...s, providerOrder: s.providerOrder.map((id) => (set.has(id) ? queue.shift()! : id)) };
  });
}

export function setProviderEnabled(id: ProviderKey, enabled: boolean): void {
  if (id === "ai") return; // AI 始终开启，不提供开关
  updateSettings((s) => ({
    ...s,
    disabledProviders: enabled ? s.disabledProviders.filter((x) => x !== id) : [...new Set([...s.disabledProviders, id])],
  }));
}
