// 发音候选：有道接口对带斜杠/标点的文本返回 500，需退回第一段文字。
import { expect, test } from "nsh/test";
import { pronounceCandidates } from "./audio";

test("发音候选：整段优先，非词条退回第一段", () => {
  expect(pronounceCandidates("check")).toEqual(["check"]);
  expect(pronounceCandidates("check/test")).toEqual(["check/test", "check"]);
  expect(pronounceCandidates("  take into account the cost ")).toEqual(["take into account the cost", "take"]);
  expect(pronounceCandidates("“check.”")).toEqual(["“check.”", "check"]);
  expect(pronounceCandidates("   ")).toEqual([]);
});
