// 查询编排：普通源随机选一个、词典信息（音标 / 例句 / 词性义项）总是单独取、
// 超长文本只调用 AI。用替身 fetch 在引擎里跑真实的 createLookup。
import { expect, test } from "nsh/test";
import { createLookup, dictPhonetic, dictSenses } from "./lookup";
import { settings, DEFAULT_SETTINGS } from "./settings";
import { ORDINARY_MAX_CHARS } from "./providers";

const DICT_JSON = {
  ec: {
    word: [
      {
        usphone: "ˈkɜːrənsi",
        trs: [{ tr: [{ l: { i: ["n. 通货，货币；通用，流行"] } }] }],
      },
    ],
  },
  blng_sents_part: {
    "sentence-pair": [{ sentence: "Tourism is the biggest foreign <b>currency</b> earner.", "sentence-translation": "旅游业是赚取外汇最多的行业。" }],
  },
};

interface Call {
  url: string;
  body: string;
}
/** 替身 fetch：有道移动版返回 HTML、有道词典返回 jsonapi、百度返回 json，其余失败 */
function stubFetch() {
  const calls: Call[] = [];
  const json = (value: unknown) =>
    new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = String(init?.body ?? "");
    calls.push({ url, body });
    if (url.includes("m.youdao.com/translate"))
      return Promise.resolve(new Response(`<ul id="translateResult"><li>货币</li></ul>`, { status: 200 }));
    if (url.includes("dict.youdao.com/jsonapi")) return Promise.resolve(json(DICT_JSON));
    if (url.includes("fanyi-api.baidu.com"))
      return Promise.resolve(json({ trans_result: [{ src: "currency", dst: "货币（百度）" }] }));
    return Promise.reject(new Error(`unexpected ${url}`));
  }) as typeof fetch;
  return calls;
}

/** 等查询结束（AI 未配置，run 立即完成；普通源与词典信息稍后到达） */
const settle = () => new Promise<void>((r) => setTimeout(r, 300));

async function withFetch(fn: (calls: Call[]) => Promise<void>) {
  const savedFetch = globalThis.fetch;
  const saved = settings();
  const calls = stubFetch();
  settings.set({ ...DEFAULT_SETTINGS, baidu: { appId: "id", secretKey: "key" } });
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = savedFetch;
    settings.set(saved);
  }
}

test("普通源只查一个（随机）：另一个源一个请求都不发", async () => {
  await withFetch(async (calls: Call[]) => {
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const lookup = createLookup({ primaryOnly: true });
      calls.length = 0;
      await lookup.run("currency");
      await settle();
      const ordinary = calls.filter((c) => c.url.includes("m.youdao.com") || c.url.includes("fanyi-api.baidu.com"));
      // 每次只有一条普通源的翻译请求
      expect(ordinary.length).toBe(1);
      const which = ordinary[0].url.includes("youdao") ? "youdao" : "baidu";
      seen.add(which);
      // 弹框显示的就是被选中的那个源
      expect(lookup.primary()?.id).toBe(which);
    }
    expect(seen.size).toBe(2); // 两个源都被抽到过
  });
});

test("单词的词典信息（音标、例句、词性义项）与选中的普通源无关", async () => {
  await withFetch(async (calls: Call[]) => {
    const lookup = createLookup({ primaryOnly: true });
    await lookup.run("currency");
    await settle();
    const dict = lookup.dictionary();
    expect(dict?.phonetic).toBe("ˈkɜːrənsi");
    expect(dict?.senses).toEqual([{ pos: "n", senses: ["通货，货币", "通用，流行"] }]);
    expect(dict?.examples?.length).toBe(1);
    // 词典请求总会发（英文单词），即使这次翻译抽到的是百度
    expect(calls.some((c) => c.url.includes("dict.youdao.com/jsonapi"))).toBe(true);
    // 选中源的 slot 里也并进了词典信息（主窗口结果卡同样要显示音标）
    const primary = lookup.primary();
    expect(primary?.status).toBe("ok");
    expect(primary?.value?.phonetic).toBe("ˈkɜːrənsi");
    expect(primary?.value?.examples?.length).toBe(1);
  });
});

test("超过 500 个字符或超过 20 个词：不选普通源，只调用 AI", async () => {
  await withFetch(async (calls: Call[]) => {
    const long = "a".repeat(ORDINARY_MAX_CHARS + 1);
    const lookup = createLookup();
    await lookup.run(long);
    await settle();
    const translation = (c: Call) =>
      c.url.includes("m.youdao.com/translate") || c.url.includes("openapi.youdao.com") || c.url.includes("fanyi-api.baidu.com");
    expect(calls.filter(translation).length).toBe(0);
    expect(lookup.slots().map((s) => s.id)).toEqual(["ai"]);
  });
});

test("关掉有道时不请求有道（音标、例句、词性义项也属于有道）", async () => {
  const savedFetch = globalThis.fetch;
  const saved = settings();
  const calls = stubFetch();
  settings.set({ ...DEFAULT_SETTINGS, disabledProviders: ["youdao"], baidu: { appId: "id", secretKey: "key" } });
  try {
    const lookup = createLookup({ primaryOnly: true });
    await lookup.run("currency");
    await settle();
    expect(calls.some((c) => c.url.includes("youdao"))).toBe(false);
    expect(dictPhonetic(lookup.dictionary())).toBe("");
    expect(dictSenses(lookup.dictionary())).toEqual([]);
    expect(lookup.primary()?.id).toBe("baidu");
  } finally {
    globalThis.fetch = savedFetch;
    settings.set(saved);
  }
});
