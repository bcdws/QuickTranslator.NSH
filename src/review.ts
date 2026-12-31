// 单词复习（旧版 Services/ReviewScheduler.cs + 后端 review.js 的待复习排序与连续天数）。
// 简化 SM-2：记得的词间隔按熟练度（ease）成倍拉长，忘了就重新开始并降低熟练度。
import {
  allStars, bumpReviewDay, keyOf, lookupCounts, patchStars, reviewDays, starOf, type ReviewProgress, type Star,
} from "./store/library";
import { localDay } from "./util";

export { localDay } from "./util";
export type ReviewGrade = "forgot" | "vague" | "remembered";

export const DEFAULT_EASE = 2.5;
const MIN_EASE = 1.3;
const DAY = 24 * 60;
/** 忘了之后 10 分钟再复习 */
const RELEARN_MINUTES = 10;
/** 间隔上限 10 年 */
const MAX_INTERVAL = 3650 * DAY;
/** 每轮最多的单词数 */
export const SESSION_LIMIT = 20;

export type ReviewState = Pick<ReviewProgress, "intervalMinutes" | "ease" | "reps" | "lapses">;

export function nextState(current: ReviewState, grade: ReviewGrade): ReviewState {
  const { intervalMinutes: last, ease, reps, lapses } = current;
  if (grade === "forgot")
    return { reps: 0, lapses: lapses + 1, ease: Math.max(MIN_EASE, ease - 0.2), intervalMinutes: RELEARN_MINUTES };
  const vague = grade === "vague";
  // 模糊：间隔只小幅增加，并降低熟练度；记得：1 天 → 3 天 → 之后按熟练度成倍增加
  const interval =
    reps === 0 ? DAY
    : vague ? Math.max(DAY, Math.round(last * 1.2))
    : reps === 1 ? 3 * DAY
    : Math.max(last + DAY, Math.round(last * ease));
  return { reps: reps + 1, lapses, ease: vague ? Math.max(MIN_EASE, ease - 0.15) : ease, intervalMinutes: Math.min(interval, MAX_INTERVAL) };
}

/** 待复习：已收藏、没标为已掌握，且从未复习过（新词）或已到复习时间 */
export function isDue(star: Star, now = Date.now()): boolean {
  return !star.mastered && (!star.review || star.review.dueAt <= now);
}

/** 一批待复习的词：先到期的旧词（按到期时间），再按查询次数从多到少的新词，再按收藏先后 */
export function dueStars(limit = SESSION_LIMIT, now = Date.now()): Star[] {
  const counts = lookupCounts();
  return allStars()
    .filter((s) => isDue(s, now))
    .sort((a, b) => {
      if (!!a.review !== !!b.review) return a.review ? -1 : 1;
      if (a.review && b.review) return a.review.dueAt - b.review.dueAt;
      return (counts.get(keyOf(b.word)) ?? 0) - (counts.get(keyOf(a.word)) ?? 0) || a.createdAt - b.createdAt;
    })
    .slice(0, limit);
}

export const dueCount = (now = Date.now()) => allStars().filter((s) => isDue(s, now)).length;

function previousDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d - 1).getTime());
}

/** 复习概况：待复习数、今天已复习次数、连续复习天数（今天还没复习时从昨天算起，不算中断） */
export function reviewStats(now = Date.now()): { due: number; today: number; streak: number } {
  const days = reviewDays();
  const today = localDay(now);
  let day = (days[today] ?? 0) > 0 ? today : previousDay(today);
  let streak = 0;
  while ((days[day] ?? 0) > 0 && streak < 400) {
    streak++;
    day = previousDay(day);
  }
  return { due: dueCount(now), today: days[today] ?? 0, streak };
}

/** 按评分计算新进度并保存 */
export function submitReview(word: string, grade: ReviewGrade, now = Date.now()): ReviewProgress | null {
  const star = starOf(word);
  if (!star) return null;
  const next = nextState(star.review ?? { intervalMinutes: 0, ease: DEFAULT_EASE, reps: 0, lapses: 0 }, grade);
  const progress: ReviewProgress = { ...next, dueAt: now + next.intervalMinutes * 60_000, lastReviewAt: now };
  patchStars([word], { review: progress });
  bumpReviewDay(localDay(now));
  return progress;
}
