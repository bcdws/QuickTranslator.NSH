// 例句拆分与用量估算。
import { expect, test } from "nsh/test";
import { parseExamples } from "./examples";
import { estimateTokens } from "./store/usage";
import { parseExtraParams } from "./ai";

test("例句：英文一行 + 中文一行，例句之间空行", () => {
  const text = "The buff made him stronger.\n增益让他更强了。\n\nThey buffed the sword.\n他们加强了这把剑。";
  expect(parseExamples(text)).toEqual([
    { en: "The buff made him stronger.", zh: "增益让他更强了。" },
    { en: "They buffed the sword.", zh: "他们加强了这把剑。" },
  ]);
});

test("例句：编号去掉，缺翻译时翻译为空", () => {
  expect(parseExamples("1. Hello there.")).toEqual([{ en: "Hello there.", zh: "" }]);
});

test("按字数估算 Token：中文每字 1 个，其余每 4 个字符 1 个", () => {
  expect(estimateTokens("你好")).toBe(2);
  expect(estimateTokens("abcd")).toBe(1);
  expect(estimateTokens("abcde")).toBe(2);
});

test("额外参数：空为 {}，非对象为 null", () => {
  expect(parseExtraParams("")).toEqual({});
  expect(parseExtraParams('{"a":1}')).toEqual({ a: 1 });
  expect(parseExtraParams("[1]")).toBe(null);
  expect(parseExtraParams("{a:1}")).toBe(null);
});
