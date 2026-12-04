// 翻译源的纯函数：百度签名（MD5）、有道 v3 签名截断与中英方向判断。
import { expect, test } from "nsh/test";
import {
  activeProviders,
  aiPromptFor,
  baiduSign,
  countChinese,
  countEnglish,
  decodeHtmlEntities,
  fitsOrdinarySource,
  mergeExtras,
  ORDINARY_MAX_BODY_BYTES,
  ORDINARY_MAX_CHARS,
  parseYoudaoDict,
  parseYoudaoSenses,
  targetLanguage,
  youdaoTruncate,
} from "./providers";
import { waitingLabel } from "./components/DefinitionView";
import { settings } from "./settings";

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

test("HTML 实体解码：有道网页版译文里的 &quot; 等还原成字符，不认识的原样保留", () => {
  expect(decodeHtmlEntities("&quot;saleDate&quot;: &#39;a&#x27; &amp;&lt;b&gt; &foo;")).toBe(`"saleDate": 'a' &<b> &foo;`);
  expect(
    parseYoudaoDict({
      blng_sents_part: { "sentence-pair": [{ sentence: "It&#39;s <b>fine</b>.", "sentence-translation": "没事&quot;。" }] },
    }).examples,
  ).toEqual([{ en: "It's fine.", zh: '没事"。' }]);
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

test("普通源只随机选一个：选中哪个就只用哪个翻译，AI 始终加入", () => {
  const saved = settings();
  const pick = (text: string) => activeProviders(text).map((p) => p.id);
  try {
    settings.set({ ...saved, providerOrder: ["youdao", "baidu", "ai"], disabledProviders: [], baidu: { appId: "id", secretKey: "key" } });
    const picks = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const ids = pick("currency");
      expect(ids.length).toBe(2);
      expect(ids[1]).toBe("ai");
      expect(["youdao", "baidu"]).toContain(ids[0]);
      picks.add(ids[0]);
    }
    // 40 次都抽到同一个源的概率约 2^-39：两种源都应该出现过
    expect(picks.size).toBe(2);

    // 关掉百度：只剩有道，不再随机
    settings.set({ ...saved, providerOrder: ["youdao", "baidu", "ai"], disabledProviders: ["baidu"] });
    expect(pick("currency")).toEqual(["youdao", "ai"]);

    // 百度没填密钥：不算可用的普通源，不会抽到它
    settings.set({ ...saved, providerOrder: ["youdao", "baidu", "ai"], disabledProviders: [], baidu: { appId: "", secretKey: "" } });
    expect(pick("currency")).toEqual(["youdao", "ai"]);

    // 长文本（超过 20 个词）、超长文本：只调用 AI
    settings.set({ ...saved, providerOrder: ["youdao", "baidu", "ai"], disabledProviders: [], baidu: { appId: "id", secretKey: "key" } });
    const twenty = Array.from({ length: 20 }, (_, i) => `w${i + 1}`).join(" ");
    expect(pick(twenty)).not.toEqual(["ai"]); // 20 个词以内仍走普通源
    expect(pick(`${twenty} w21`)).toEqual(["ai"]);
    // 一个词但超长（粘贴进来的长串）：普通源也发不出去，只调用 AI
    expect(pick("a".repeat(ORDINARY_MAX_CHARS + 1))).toEqual(["ai"]);
    expect(pick("a".repeat(ORDINARY_MAX_CHARS))).not.toEqual(["ai"]);
  } finally {
    settings.set(saved);
  }
});

test("普通源一次最多 500 个字符（实测：有道移动版接口的译文字数会被静默截断）", () => {
  expect(fitsOrdinarySource("a".repeat(500))).toBe(true);
  expect(fitsOrdinarySource("a".repeat(501))).toBe(false);
  expect(fitsOrdinarySource(`  ${"a".repeat(500)}  `)).toBe(true);
  expect(ORDINARY_MAX_CHARS).toBe(500);
});

test("有道的字节上限：请求体不超过 2 KB（超过就 413）；百度只看字符数", () => {
  // 500 个汉字编码后约 4.5 KB：字数没超 500，但请求体超了 2 KB，有道装不下
  expect(fitsOrdinarySource("中".repeat(500), "youdao")).toBe(false);
  expect(fitsOrdinarySource("中".repeat(500), "baidu")).toBe(true);
  // 200 个汉字约 1.8 KB：有道也可以
  expect(fitsOrdinarySource("中".repeat(200), "youdao")).toBe(true);
  expect(ORDINARY_MAX_BODY_BYTES).toBe(2000);
});
