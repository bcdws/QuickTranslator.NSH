// 主窗口的分区与跨页面导航（收藏列表里点「查询」→ 切到查词并查这个词），以及各窗口的开关。
import { signal } from "nsh";
import { Window } from "nsh/desktop";

export type MainTab = "lookup" | "stars";
export const mainTab = signal<MainTab>("lookup");
export const pendingMainLookup = signal<{ text: string; seq: number } | null>(null);
let seq = 0;

/** 在主窗口「查词」中查询 text */
export function lookupInMain(text: string) {
  mainTab.set("lookup");
  pendingMainLookup.set({ text, seq: ++seq });
}

/** 打开（或已打开）后还原并聚焦：窗口在别的程序后面时也能看到 */
export function present(id: string) {
  setTimeout(() => {
    const w = Window.get(id);
    w?.restore();
    w?.focus();
  }, 30);
}

/** 收藏详情窗口正在显示的词；null 是关闭 */
export const detailWord = signal<string | null>(null);
export function openDetail(word: string) {
  detailWord.set(word);
  present("star-detail");
}
export const closeDetail = () => detailWord.set(null);

export const isReviewOpen = signal(false);
export function setReviewOpen(open: boolean) {
  isReviewOpen.set(open);
  if (open) present("review");
}

export type SettingsSection = "general" | "appearance" | "capture" | "providers" | "ai" | "sync" | "about";
export const isSettingsOpen = signal(false);
export const currentSettingsSection = signal<SettingsSection>("general");
export const setSettingsSection = (section: SettingsSection) => currentSettingsSection.set(section);
export const setSettingsOpen = (open: boolean) => isSettingsOpen.set(open);
/** 打开设置（可指定分区）并带到前面 */
export function openSettings(section?: SettingsSection) {
  if (section) setSettingsSection(section);
  setSettingsOpen(true);
  present("settings");
}
