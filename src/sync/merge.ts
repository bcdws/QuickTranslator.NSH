// 两份词库合并（本机 ↔ 同步仓库），结果与合并顺序无关，重复合并不变：
// - 收藏：同一个词取修改时间晚的；删除记录晚于（或等于）收藏的修改时间时视为已删除；
// - 删除记录：同一个词取较晚的删除时间；
// - 查词记录：按「时间 + 单词」去重后按时间排序，重新编号；
// - 每日复习次数：同一天取较大的（两台电脑同一天都复习时会少算，不会重复累加）。
import { keyOf, type LibraryData, type LookupRecord, type Star } from "../store/library";

const MAX_LOOKUPS = 20000;

export function mergeLibraries(a: LibraryData, b: LibraryData): LibraryData {
  const deleted: Record<string, number> = { ...(a.deleted ?? {}) };
  for (const [k, t] of Object.entries(b.deleted ?? {})) deleted[k] = Math.max(deleted[k] ?? 0, t);

  const stars = new Map<string, Star>();
  for (const s of [...(a.stars ?? []), ...(b.stars ?? [])]) {
    const k = keyOf(s.word);
    const cur = stars.get(k);
    if (!cur || s.updatedAt > cur.updatedAt) stars.set(k, s);
  }
  const live = [...stars.values()].filter((s) => !(deleted[keyOf(s.word)] >= s.updatedAt));
  // 仍在收藏中的词不需要删除记录
  for (const s of live) delete deleted[keyOf(s.word)];
  live.sort((x, y) => y.createdAt - x.createdAt);

  const seen = new Set<string>();
  const lookups: LookupRecord[] = [];
  for (const l of [...(a.lookups ?? []), ...(b.lookups ?? [])].sort((x, y) => x.createdAt - y.createdAt)) {
    const k = `${l.createdAt}|${keyOf(l.word)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    lookups.push(l);
  }
  const trimmed = lookups.slice(-MAX_LOOKUPS).map((l, i) => ({ ...l, id: i + 1 }));

  const reviewDays: Record<string, number> = { ...(a.reviewDays ?? {}) };
  for (const [day, n] of Object.entries(b.reviewDays ?? {})) reviewDays[day] = Math.max(reviewDays[day] ?? 0, n);

  return { version: 1, stars: live, lookups: trimmed, reviewDays, deleted };
}

/** 内容是否相同（决定要不要上传 / 写回） */
export function sameLibrary(a: LibraryData, b: LibraryData): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
