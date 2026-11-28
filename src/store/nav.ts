// 主窗口的分区与跨页面导航（收藏列表里点「查询」→ 切到查词并查这个词）。
import { signal } from "nsh";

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
}
export function closeDetail() {
  detail.set(null);
}

// ---------- 复习窗口 ----------
const reviewOpen = signal(false);
export const isReviewOpen = () => reviewOpen();
export function setReviewOpen(open: boolean) {
  reviewOpen.set(open);
}
