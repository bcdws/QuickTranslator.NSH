// 翻译源的纯函数：百度签名（MD5）、有道 v3 签名截断与中英方向判断。
import { expect, test } from "nsh/test";
import {
  aiPromptFor,
  baiduSign,
  countChinese,
  countEnglish,
  mergeExtras,
  parseYoudaoDict,
  parseYoudaoSenses,
  targetLanguage,
  youdaoTruncate,
} from "./providers";
import { waitingLabel } from "./components/DefinitionView";

test("有道词典释义：按词性分组、去掉变形说明、跳过人名音译、每组最多 4 条", () => {
  expect(parseYoudaoSenses(["n. 总结；摘要；概要（summary 的复数）"])).toEqual([
    { pos: "n", senses: ["总结", "摘要", "概要"] },
  ]);
  expect(
    parseYoudaoSenses([
      "v. 跑，奔跑；参加（赛跑），举行（比赛）；跑垒；奔忙，赶快去；管理，经营",
      "n. 跑步，赛跑；旅程",
      "【名】 （Run）（塞）鲁恩（人名）",
    ])
  ).toEqual([
    { pos: "v", senses: ["跑，奔跑", "参加（赛跑），举行（比赛）", "跑垒", "奔忙，赶快去"] },
    { pos: "n", senses: ["跑步，赛跑", "旅程"] },
  ]);
  expect(parseYoudaoSenses([""])).toEqual([]);
  // 整个 jsonapi 响应里带出来
  const r = parseYoudaoDict({ ec: { word: [{ usphone: "ˈsʌməriz", trs: [{ tr: [{ l: { i: ["n. 总结；摘要"] } }] }] }] } });
  expect(r.senses).toEqual([{ pos: "n", senses: ["总结", "摘要"] }]);
});

test("等待状态：查询中 → 等待中（已连上）→ 思考中；3 秒起带秒数；不出现「AI」", () => {
  const t0 = 1_000_000;
  const slot = (extra: object) => ({ id: "ai" as const, status: "loading" as const, startedAt: t0, ...extra });
  expect(waitingLabel(slot({}), t0 + 1000)).toBe("查询中…");
  expect(waitingLabel(slot({ connected: true }), t0 + 2000)).toBe("等待中…");
  expect(waitingLabel(slot({ connected: true }), t0 + 15_400)).toBe("等待中… 15 秒");
  expect(waitingLabel(slot({ connected: true, thinking: true }), t0 + 46_000)).toBe("思考中… 46 秒");
  expect(waitingLabel(null, t0)).toBe("查询中…");
});

test("AI 提示词：单词（含中文词语）用单词提示词，短语、句子、段落用翻译提示词", () => {
  const ai = { prompt: "WORD", sentencePrompt: "SENTENCE" };
  expect(aiPromptFor("response", ai)).toBe("WORD");
  expect(aiPromptFor("货币", ai)).toBe("WORD");
  expect(aiPromptFor("give up", ai)).toBe("SENTENCE");
  expect(aiPromptFor("- If changing scraping behavior, include the sample.", ai)).toBe("SENTENCE");
  expect(aiPromptFor("用 Native Shell 复刻的查词工具", ai)).toBe("SENTENCE");
});

test("附加信息并进翻译结果：源自带音标优先，例句取附加信息；还没到时原样", () => {
  const value = { lines: [{ text: "货币" }] };
  expect(mergeExtras(value, null)).toBe(value);
  const ex = [{ en: "A currency.", zh: "一种货币。" }];
  expect(mergeExtras(value, { phonetic: "ˈkɜːrənsi", examples: ex })).toEqual({
    lines: [{ text: "货币" }],
    phonetic: "ˈkɜːrənsi",
    examples: ex,
  });
  expect(mergeExtras({ ...value, phonetic: "官方" }, { phonetic: "词典", examples: [] }).phonetic).toBe("官方");
});

test("有道词典：美式音标优先，双语例句去标签、跳过不完整的、最多 2 条", () => {
  const r = parseYoudaoDict({
    ec: { word: [{ usphone: "ˈkɜːrənsi", ukphone: "ˈkʌrənsi" }] },
    blng_sents_part: {
      "sentence-pair": [
        { sentence: "Tourism is the biggest foreign <b>currency</b> earner.", "sentence-translation": "旅游业是赚取外汇最多的行业。" },
        { sentence: "No translation here." },
        { sentence: "They  share a currency.", "sentence-translation": "他们货币通用。" },
        { sentence: "Third one.", "sentence-translation": "第三条。" },
      ],
    },
  });
  expect(r.phonetic).toBe("ˈkɜːrənsi");
  expect(r.examples).toEqual([
    { en: "Tourism is the biggest foreign currency earner.", zh: "旅游业是赚取外汇最多的行业。" },
    { en: "They share a currency.", zh: "他们货币通用。" },
  ]);
  expect(parseYoudaoDict({})).toEqual({ phonetic: undefined, examples: [], lemma: undefined });
});

test("有道词典：变形词没有音标时取出原形（英英词头优先，其次释义里的「（x 的复数）」）", () => {
  const plural = { ec: { word: [{ trs: [{ tr: [{ l: { i: ["n. 环境（environment 的复数）"] } }] }] }] } };
  expect(parseYoudaoDict(plural).lemma).toBe("environment");
  expect(parseYoudaoDict({ ...plural, ee: { word: { "return-phrase": { l: { i: "environ" } } } } }).lemma).toBe("environ");
  expect(parseYoudaoDict(plural).phonetic).toBe(undefined);
});

test("附加信息里借用原形的音标：带上原形；源自带音标时不用", () => {
  const extra = { phonetic: "ɪnˈvaɪrənmənt", phoneticOf: "environment" };
  expect(mergeExtras({ lines: [] }, extra)).toEqual({ lines: [], ...extra, examples: undefined });
  expect(mergeExtras({ lines: [], phonetic: "官方" }, extra).phoneticOf).toBe(undefined);
});

test("百度签名 = MD5(appid + q + salt + 密钥)", () => {
  // 百度文档示例：appid=2015063000000001 q=apple salt=1435660288 key=12345678
  expect(baiduSign("2015063000000001", "apple", "1435660288", "12345678")).toBe("f89f9594663708c1605f3d736d01d2d4");
});

test("有道签名 q 截断：超过 20 个字符取前 10 + 长度 + 后 10", () => {
  expect(youdaoTruncate("production")).toBe("production");
  expect(youdaoTruncate("abcdefghijklmnopqrst")).toBe("abcdefghijklmnopqrst");
  expect(youdaoTruncate("abcdefghijklmnopqrstuvwxyz")).toBe("abcdefghij26qrstuvwxyz");
});

test("中文多于英文时 zh→en", () => {
  expect(countChinese("你好 world") > countEnglish("你好 world")).toBe(false);
  expect(countChinese("你好世界 hi") > countEnglish("你好世界 hi")).toBe(true);
});

test("翻译方向：英文→中文，中文→英文，句子看中英占比", () => {
  expect(targetLanguage("hello")).toBe("zh");
  expect(targetLanguage("take into account the cost")).toBe("zh");
  expect(targetLanguage("你好")).toBe("en");
  expect(targetLanguage("随便看看这个吧 hello")).toBe("en");
  expect(targetLanguage("Translate this sentence for me 谢谢")).toBe("zh");
});
