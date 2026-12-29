// 主窗口的分区与跨页面导航（收藏列表里点「查询」→ 切到查词并查这个词）。
import { signal } from "nsh";
import { Window } from "nsh/desktop";

export type MainTab = "lookup" | "stars";

const tab = signal<MainTab>("lookup");
const pendingLookup = signal<{ text: string; seq: number } | null>(null);
let seq = 0;

export const mainTab = () => tab();
export function setMainTab(next: MainTab) {
  tab.set(next);
}

/** 在主窗口「查词」中查询 text */
export function lookupInMain(text: string) {
  tab.set("lookup");
  pendingLookup.set({ text, seq: ++seq });
}
export const pendingMainLookup = () => pendingLookup();

// ---------- 收藏详情窗口 ----------
const detail = signal<string | null>(null);
export const detailWord = () => detail();
export function openDetail(word: string) {
  detail.set(word);
  present("star-detail");
}
export function closeDetail() {
  detail.set(null);
}

// ---------- 复习窗口 ----------
const reviewOpen = signal(false);
export const isReviewOpen = () => reviewOpen();
export function setReviewOpen(open: boolean) {
  reviewOpen.set(open);
  if (open) present("review");
}

// ---------- 把窗口带到前面 ----------
/** 打开（或已打开）后还原并聚焦：窗口在别的程序后面时也能看到 */
export function present(id: string) {
  setTimeout(() => {
    const w = Window.get(id);
    if (!w) return;
    w.restore();
    w.focus();
  }, 30);
}

// ---------- 设置窗口 ----------
export type SettingsSection = "general" | "appearance" | "capture" | "providers" | "ai" | "sync" | "about";
const settingsOpen = signal(false);
const settingsSection = signal<SettingsSection>("general");
export const isSettingsOpen = () => settingsOpen();
export const currentSettingsSection = () => settingsSection();
export function setSettingsSection(section: SettingsSection) {
  settingsSection.set(section);
}
export function setSettingsOpen(open: boolean) {
  settingsOpen.set(open);
}
/** 打开设置（可指定分区）并带到前面 */
export function openSettings(section?: SettingsSection) {
  if (section) settingsSection.set(section);
  settingsOpen.set(true);
  present("settings");
}
