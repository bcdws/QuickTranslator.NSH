// 同步合并：取较新的修改、删除记录生效、查词记录去重、重复合并不变。
import { expect, test } from "nsh/test";
import { mergeLibraries } from "./merge";
import type { LibraryData, Star } from "../store/library";

const star = (word: string, updatedAt: number, patch: Partial<Star> = {}): Star => ({
  word,
  pronounce: "",
  explain: "",
  termType: "word",
  context: "",
  app: "",
  title: "",
  url: "",
  examples: "",
  createdAt: updatedAt,
  updatedAt,
  mastered: false,
  review: null,
  ...patch,
});
const lib = (p: Partial<LibraryData>): LibraryData => ({ version: 1, stars: [], lookups: [], reviewDays: {}, deleted: {}, ...p });
const lookup = (word: string, createdAt: number) => ({ id: 0, word, context: "", app: "", title: "", createdAt });

test("同一个词取修改时间晚的；两边各自的新词都保留", () => {
  const a = lib({ stars: [star("apple", 10, { explain: "旧" }), star("pear", 5)] });
  const b = lib({ stars: [star("Apple", 20, { explain: "新" }), star("kiwi", 7)] });
  const m = mergeLibraries(a, b);
  expect(m.stars.map((s) => s.word).sort()).toEqual(["Apple", "kiwi", "pear"]);
  expect(m.stars.find((s) => s.word === "Apple")?.explain).toBe("新");
});

test("删除记录晚于收藏时删除；之后重新收藏则保留", () => {
  const a = lib({ stars: [star("apple", 10)] });
  const deletedLater = lib({ deleted: { apple: 20 } });
  expect(mergeLibraries(a, deletedLater).stars).toEqual([]);
  expect(mergeLibraries(a, deletedLater).deleted).toEqual({ apple: 20 });
  const restarred = lib({ stars: [star("apple", 30)] });
  const m = mergeLibraries(restarred, deletedLater);
  expect(m.stars.length).toBe(1);
  expect(m.deleted).toEqual({});
});

test("查词记录去重并按时间重新编号；每日复习次数取较大", () => {
  const a = lib({ lookups: [lookup("a", 1), lookup("b", 3)], reviewDays: { "2026-11-27": 2 } });
  const b = lib({ lookups: [lookup("a", 1), lookup("c", 2)], reviewDays: { "2026-11-27": 5, "2026-11-28": 1 } });
  const m = mergeLibraries(a, b);
  expect(m.lookups.map((l) => `${l.id}:${l.word}`)).toEqual(["1:a", "2:c", "3:b"]);
  expect(m.reviewDays).toEqual({ "2026-11-27": 5, "2026-11-28": 1 });
});

test("合并与顺序无关、重复合并不变", () => {
  const a = lib({ stars: [star("x", 3)], lookups: [lookup("x", 1)], deleted: { y: 4 } });
  const b = lib({ stars: [star("y", 2), star("z", 6)], lookups: [lookup("z", 2)] });
  const ab = mergeLibraries(a, b);
  expect(JSON.stringify(ab)).toBe(JSON.stringify(mergeLibraries(b, a)));
  expect(JSON.stringify(mergeLibraries(ab, b))).toBe(JSON.stringify(ab));
});
