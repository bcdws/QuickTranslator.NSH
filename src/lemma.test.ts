// 原形拆分、分类与掌握程度（旧版 LemmaParser / TermType / Mastery 的行为）。
import { expect, test } from "nsh/test";
import { isLongText, isWordOrPhrase, masteryOf, normalizeWord, splitLemma, termTypeOf, wordCount } from "./lemma";

test("AI 回复第一行是原形时拆出来", () => {
  expect(splitLemma("buff\nv. 增强", true)).toEqual({ lemma: "buff", body: "v. 增强" });
  expect(splitLemma("buff（原形）\nv. 增强", true)?.lemma).toBe("buff");
  expect(splitLemma("Form\nn. 表格", true)?.lemma).toBe("form");
  expect(splitLemma("API\nn. 接口", true)?.lemma).toBe("API");
});

test("第一行没输出完整时等待；不是单词时原样显示", () => {
  expect(splitLemma("buf", false)).toBe(null);
  expect(splitLemma("你好世界\n", true)).toEqual({ lemma: null, body: "你好世界\n" });
});

test("单词 / 句子分类与能否生成例句", () => {
  expect(termTypeOf("running")).toBe("word");
  expect(termTypeOf("你好")).toBe("word");
  expect(termTypeOf("take into account")).toBe("sentence");
  expect(isWordOrPhrase("take into account")).toBe(true);
  expect(isWordOrPhrase("I like it.")).toBe(false);
  expect(normalizeWord("iPhone")).toBe("iPhone");
});

test("词数：超过 10 个词按长文本处理（中文按字计）", () => {
  expect(wordCount("take into account the cost")).toBe(5);
  expect(isLongText("take into account the cost")).toBe(false);
  expect(isLongText("one two three four five six seven eight nine ten")).toBe(false);
  expect(isLongText("one two three four five six seven eight nine ten eleven")).toBe(true);
  expect(isLongText("你好世界")).toBe(false);
  expect(isLongText("今天天气很好我们出去玩吧")).toBe(true);
});

test("掌握程度：新词 / 学习中 / 已掌握（21 天或手动）", () => {
  expect(masteryOf(false, 0)).toBe("new");
  expect(masteryOf(false, 1440)).toBe("learning");
  expect(masteryOf(false, 21 * 1440)).toBe("mastered");
  expect(masteryOf(true, 0)).toBe("mastered");
});
