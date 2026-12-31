// settings.json 的共享内存状态与串行写入。兼容旧版本的校验、迁移只在读取时运行。
import { signal } from "nsh";
import { readFile, rename } from "fs/promises";
import { DEFAULT_SETTINGS, readSettings, type ProviderKey, type Settings } from "./settings/schema";
import { dataFile, debounce, errorText, isNotFound, writeDataFile } from "./util";

export { dataDir } from "./util";
export * from "./settings/schema";
export * from "./settings/hotkeys";
export * from "./settings/prompts";

export const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const settingsPath = () => dataFile("settings.json");
const firstRunFlag = signal(false);
export const isFirstRun = () => firstRunFlag();
export const dismissFirstRun = () => firstRunFlag.set(false);

// 读取失败时不允许把默认设置写回。写入失败时保留内存中的改动，允许重试。
export const readError = signal("");
export const saveError = signal("");
export const recovering = signal(false);
let loaded = false;
let dirty = false;
let saveChain: Promise<void> = Promise.resolve();

const scheduleSave = debounce(() => void flushSettings(), 400);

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
        readError.set(`读取设置失败：${errorText(e)}`);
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
    readError.set(`无法备份原设置，已停止重建：${errorText(e)}`);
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
  scheduleSave();
}

/** 改几项设置 */
export const patchSettings = (patch: Partial<Settings>) => updateSettings((s) => ({ ...s, ...patch }));

/** 等待所有已排队的写入，失败时保留重试状态。退出和更新安装前也走这里。 */
export function flushSettings(): Promise<void> {
  scheduleSave.cancel();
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
      await writeDataFile(path, JSON.stringify(snapshot, null, 2));
      saveError.set("");
    } catch (e) {
      if (settings() === snapshot) dirty = true;
      saveError.set(`保存设置失败：${errorText(e)}`);
    }
  });
  return saveChain;
}

export function setProviderEnabled(id: ProviderKey, enabled: boolean): void {
  if (id === "ai") return; // AI 始终开启，不提供开关
  updateSettings((s) => ({
    ...s,
    disabledProviders: enabled ? s.disabledProviders.filter((x) => x !== id) : [...new Set([...s.disabledProviders, id])],
  }));
}
