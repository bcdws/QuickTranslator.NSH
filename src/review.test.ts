// 复习调度（旧版 ReviewScheduler）与待复习排序、连续天数。
import { expect, test } from "nsh/test";
import { DEFAULT_EASE, dueStars, localDay, nextState, reviewStats, submitReview } from "./review";
import { __setLibraryForTest, starOf, type Star } from "./store/library";

const DAY = 1440;
const fresh = { intervalMinutes: 0, ease: DEFAULT_EASE, reps: 0, lapses: 0 };

test("记得：1 天 → 3 天 → 按熟练度成倍", () => {
  const a = nextState(fresh, "remembered");
  expect(a.intervalMinutes).toBe(DAY);
  const b = nextState(a, "remembered");
  expect(b.intervalMinutes).toBe(3 * DAY);
  const c = nextState(b, "remembered");
  expect(c.intervalMinutes).toBe(Math.round(3 * DAY * 2.5));
});

test("忘了：10 分钟后重来、熟练度下降、计一次遗忘", () => {
  const s = nextState({ intervalMinutes: 10 * DAY, ease: 2.5, reps: 4, lapses: 0 }, "forgot");
  expect(s).toEqual({ intervalMinutes: 10, ease: 2.3, reps: 0, lapses: 1 });
});

test("模糊：间隔小幅增加，熟练度不低于 1.3", () => {
  const s = nextState({ intervalMinutes: 10 * DAY, ease: 1.35, reps: 3, lapses: 0 }, "vague");
  expect(s.intervalMinutes).toBe(12 * DAY);
  expect(s.ease).toBe(1.3);
});

const star = (word: string, patch: Partial<Star> = {}): Star => ({
  word,
  pronounce: "",
  explain: "",
  termType: "word",
  context: "",
  app: "",
  title: "",
  url: "",
  examples: "",
  createdAt: 0,
  updatedAt: 0,
  mastered: false,
  review: null,
  ...patch,
});

test("待复习排序：到期旧词在前，新词按查询次数，已掌握和未到期的不出现", () => {
  const now = Date.now();
  const review = (dueAt: number) => ({ intervalMinutes: DAY, ease: 2.5, reps: 1, lapses: 0, dueAt, lastReviewAt: 0 });
  __setLibraryForTest({
    stars: [
      star("new-rare", { createdAt: 1 }),
      star("new-frequent", { createdAt: 2 }),
      star("due-late", { review: review(now - 1000) }),
      star("due-early", { review: review(now - 5000) }),
      star("not-due", { review: review(now + 60_000) }),
      star("mastered", { mastered: true }),
    ],
    lookups: [1, 2, 3].map((id) => ({ id, word: "new-frequent", context: "", app: "", title: "", createdAt: 0 })),
  });
  expect(dueStars(20, now).map((s) => s.word)).toEqual(["due-early", "due-late", "new-frequent", "new-rare"]);
});

test("评分后写入进度与当天复习次数；连续天数从今天往前数", () => {
  const now = Date.now();
  const yesterday = localDay(now - 86_400_000);
  __setLibraryForTest({ stars: [star("hello")], reviewDays: { [yesterday]: 3 } });
  expect(reviewStats(now).streak).toBe(1); // 今天还没复习：从昨天算起
  submitReview("hello", "remembered", now);
  expect(starOf("hello")?.review?.intervalMinutes).toBe(DAY);
  expect(reviewStats(now)).toEqual({ due: 0, today: 1, streak: 2 });
});
