// 复习提醒（旧版 Services/ReviewReminder.cs）：启动 1 分钟后、之后每 30 分钟、以及电脑从睡眠中唤醒时检查，
// 有待复习的单词就发系统通知，每天最多 2 次、两次之间至少隔 3 小时；点击通知开始复习。
import { effect, untracked, wakeCount, Notifications, Storage } from "nsh";
import { settings } from "./settings";
import { dueCount } from "./review";
import { localDay } from "./util";

const NOTIFICATION_ID = "review";
const MAX_PER_DAY = 2;
const MIN_GAP_MS = 3 * 60 * 60 * 1000;

async function maybeRemind(): Promise<void> {
  if (!settings().reviewReminder) return;
  const due = dueCount();
  if (due <= 0) return;
  const key = `reminder:${localDay()}`;
  const raw = await Storage.getItem(key).catch(() => null);
  const state = raw ? (JSON.parse(raw) as { count: number; last: number }) : { count: 0, last: 0 };
  if (state.count >= MAX_PER_DAY || Date.now() - state.last < MIN_GAP_MS) return;
  const shown = await Notifications.show({
    id: NOTIFICATION_ID,
    title: "Quick Translator",
    body: `有 ${due} 个单词待复习，点击开始复习。`,
  }).catch(() => false);
  if (shown) await Storage.setItem(key, JSON.stringify({ count: state.count + 1, last: Date.now() })).catch(() => {});
}

export function startReviewReminders(openReview: () => void): void {
  try {
    Notifications.on("press", (e) => {
      if (e.id === NOTIFICATION_ID) openReview();
    });
  } catch {
    // 没有通知能力（测试环境等）
  }
  setTimeout(() => void maybeRemind(), 60_000);
  setInterval(() => void maybeRemind(), 30 * 60_000);
  // 从睡眠中唤醒（离开电脑一段时间回来）
  let first = true;
  effect(() => {
    wakeCount();
    if (first) {
      first = false;
      return;
    }
    untracked(() => void maybeRemind());
  });
}
