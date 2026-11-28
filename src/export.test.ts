// 导出格式：CSV 转义（逗号、引号、换行）与 BOM；TXT 分隔。
import { expect, test } from "nsh/test";
import { toCsv, toTxt } from "./export";
import type { Star } from "./store/library";

const star = (word: string, explain: string): Star => ({
  word,
  pronounce: "/x/",
  explain,
  termType: "word",
  context: 'He said "hi", then left.',
  app: "chrome",
  title: "",
  url: "",
  examples: "",
  createdAt: new Date(2026, 0, 2, 3, 4).getTime(),
  updatedAt: 0,
  mastered: false,
  review: null,
});

test("CSV 带 BOM、表头，含逗号/引号/换行的字段加引号", () => {
  const csv = toCsv([star("hi", "int. 你好\nn. 招呼")]);
  expect(csv.startsWith("﻿单词,发音,释义,分类,掌握程度,上下文,程序,窗口,收藏时间\r\n")).toBe(true);
  expect(csv).toContain('hi,/x/,"int. 你好\nn. 招呼",单词,新词,"He said ""hi"", then left.",chrome,,2026-01-02 03:04');
});

test("TXT 每个词条一段", () => {
  const txt = toTxt([star("a", "x"), star("b", "y")]);
  expect(txt).toContain("a  /x/\r\nx\r\n上下文：");
  expect(txt).toContain("-".repeat(40));
});
