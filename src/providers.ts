// 翻译源：有道、百度（普通源，每次随机用一个）和 AI（流式，始终加入）。每个源把查询文本转成统一的释义行。
import { createHash } from "crypto";
import { chat } from "./ai";
import { renderPrompt, type CaptureContext } from "./context";
import { isLongText, isSingleWord, termTypeOf } from "./lemma";
import { addSenses, splitSenses, type SenseGroup } from "./senses";
import { settings } from "./settings";

export type ProviderId = "youdao" | "baidu" | "ai";

/** 单词的词典信息（有道词典网页接口），和这次随机选中哪个普通源无关，查单词时总是单独取一次 */
export interface ProviderExtras {
  phonetic?: string;
  /** 音标其实是这个词（原形）的：查的是变形词、有道只给了原形的音标时 */
  phoneticOf?: string;
  /** 双语例句 */
  examples?: { en: string; zh: string }[];
  /** 按词性的义项：弹框先显示它，模型的义项到了再并进来 */
  senses?: SenseGroup[];
}
export interface DictInfo extends ProviderExtras {
  /** 变形词的原形（environments → environment），模型没给原形时收藏、记录用它 */
  lemma?: string;
}
export interface ProviderResult extends ProviderExtras {
  lines: { pos?: string; text: string }[];
}

/** 流式源的进度回调：界面据此显示「等待中」「思考中」 */
export interface StreamProgress {
  /** 服务已响应，在等模型开始输出 */
  onConnected?: () => void;
  onThinking?: () => void;
}

export interface Provider {
  id: ProviderId;
  label: string;
  run(text: string): Promise<ProviderResult>;
  /** 流式源（AI）：增量文本通过 onDelta 交付；signal 中止请求（窗口关闭） */
  stream?(
    text: string,
    onDelta: (delta: string) => void,
    context?: CaptureContext | null,
    signal?: AbortSignal,
    progress?: StreamProgress
  ): Promise<ProviderResult>;
}

/** 把词典信息（音标、例句、词性义项）并进翻译结果：源自带音标时（有道官方接口）用它 */
export function mergeExtras(value: ProviderResult, extra: ProviderExtras | DictInfo | null): ProviderResult {
  if (!extra) return value;
  const own = !!value.phonetic;
  return {
    ...value,
    phonetic: own ? value.phonetic : extra.phonetic,
    phoneticOf: own ? value.phoneticOf : extra.phoneticOf,
    examples: extra.examples?.length ? extra.examples : value.examples,
    senses: extra.senses?.length ? extra.senses : value.senses,
  };
}

// ---------- 有道 ----------
// 配置了有道智云 appKey / secret 时走官方接口（返回词典释义与音标），未配置或失败时走移动版免 key 接口。

const sha256 = (input: string) => createHash("sha256").update(input).digest("hex");

/** 有道智云 v3 签名规则：q 超过 20 个字符时取前 10 + 长度 + 后 10 */
export function youdaoTruncate(q: string): string {
  return q.length <= 20 ? q : `${q.slice(0, 10)}${q.length}${q.slice(-10)}`;
}

/** 有道智云文本翻译：单词返回 basic 里的释义与音标；失败返回 null 交给免 key 接口 */
async function officialYoudao(text: string): Promise<ProviderResult | null> {
  const { appKey, appSecret } = settings().youdao;
  if (!appKey || !appSecret) return null;
  const q = text.trim();
  const zhTarget = targetLanguage(q) === "zh";
  const salt = String(Date.now());
  const curtime = String(Math.floor(Date.now() / 1000));
  const query = new URLSearchParams({
    q, from: zhTarget ? "en" : "zh-CHS", to: zhTarget ? "zh-CHS" : "en", appKey, salt, curtime, signType: "v3",
    sign: sha256(appKey + youdaoTruncate(q) + salt + curtime + appSecret),
  });
  try {
    const res = await fetch(`https://openapi.youdao.com/api?${query}`, { signal: AbortSignal.timeout(6000) });
    const data = (await res.json()) as { errorCode?: string; translation?: string[]; basic?: Record<string, string> & { explains?: string[] } };
    if (!res.ok || data.errorCode !== "0") return null;
    const { basic } = data;
    const explains = (basic?.explains ?? []).filter((t) => t.trim());
    const lines = (explains.length ? explains : data.translation ?? []).map((t) => ({ text: String(t).trim() })).filter((l) => l.text);
    const phonetic = zhTarget ? basic?.["us-phonetic"] || basic?.phonetic || basic?.["uk-phonetic"] : undefined;
    return lines.length ? { phonetic, lines } : null;
  } catch {
    return null;
  }
}

/** 弹框里显示的例句条数 */
const MAX_EXAMPLES = 2;

type YoudaoPhones = { usphone?: string; ukphone?: string; trs?: { tr?: { l?: { i?: string[] } }[] }[] }[];
export interface YoudaoDictJson {
  ec?: { word?: YoudaoPhones };
  simple?: { word?: YoudaoPhones };
  /** 英英释义：return-phrase 是原形（environments → environment） */
  ee?: { word?: { "return-phrase"?: { l?: { i?: string } } } };
  blng_sents_part?: { "sentence-pair"?: { sentence?: string; "sentence-translation"?: string }[] };
}

/** HTML 实体 → 字符（有道网页版译文、词典例句里的 &quot; &#39; &amp; 等） */
export function decodeHtmlEntities(s: string): string {
  const named: Record<string, string> = { quot: '"', apos: "'", amp: "&", lt: "<", gt: ">", nbsp: " " };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return named[e.toLowerCase()] ?? m;
  });
}

const plain = (s?: string) => decodeHtmlEntities((s ?? "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

/**
 * 有道词典 jsonapi 的响应 → 音标（美式优先，没有时用英式）+ 双语例句（最多 MAX_EXAMPLES 条），
 * 以及原形（变形词有道不给音标，要拿原形再查一次）。
 */
export function parseYoudaoDict(data: YoudaoDictJson): DictInfo {
  const w = data.ec?.word?.[0];
  const phonetic = w?.usphone || w?.ukphone || data.simple?.word?.[0]?.usphone || undefined;
  const examples = (data.blng_sents_part?.["sentence-pair"] ?? [])
    .map((p) => ({ en: plain(p.sentence), zh: plain(p["sentence-translation"]) }))
    .filter((e) => e.en && e.zh)
    .slice(0, MAX_EXAMPLES);
  // 原形：英英词典的词头；没有时从释义里的「（environment 的复数）」取
  const fromEe = data.ee?.word?.["return-phrase"]?.l?.i;
  const firstTr = w?.trs?.[0]?.tr?.[0]?.l?.i?.[0] ?? "";
  const fromTr = firstTr.match(/[（(]\s*([A-Za-z][A-Za-z'-]*)\s*的[^）)]*[）)]/)?.[1];
  const lemma = (fromEe || fromTr || "").trim() || undefined;
  const senses = parseYoudaoSenses((w?.trs ?? []).map((t) => t.tr?.[0]?.l?.i?.[0] ?? ""));
  return { phonetic, examples, lemma, senses: senses.length ? senses : undefined };
}

/** 词典释义每个词性最多几条（run 这种词有几十条）；模型的义项再按词性并进来 */
const MAX_DICT_SENSES = 4;

/**
 * 有道词典的释义行 → 按词性分组的义项：
 * 「n. 总结；摘要；概要（summary 的复数）」→ { pos: "n", senses: ["总结", "摘要", "概要"] }。
 * 去掉末尾「（x 的复数）」这类变形说明；「【名】」开头的人名音译不要；同词性合并，每组最多 MAX_DICT_SENSES 条。
 */
export function parseYoudaoSenses(lines: string[]): SenseGroup[] {
  const groups: SenseGroup[] = [];
  for (const line of lines.map(plain)) {
    if (line.startsWith("【名】")) continue;
    const [, pos = "", body = line] = line.match(/^([a-z]+)\.\s*(.+)$/i) ?? [];
    addSenses(groups, pos.toLowerCase(), splitSenses(body.replace(/[（(]\s*[A-Za-z][A-Za-z' -]*\s*的[^）)]*[）)]\s*$/, "")));
  }
  return groups.map((g) => ({ pos: g.pos, senses: g.senses.slice(0, MAX_DICT_SENSES) }));
}

const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36";
async function fetchYoudaoDict(word: string, signal: AbortSignal): Promise<DictInfo> {
  const res = await fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}`, {
    headers: { "User-Agent": DESKTOP_UA, Referer: "https://dict.youdao.com/" },
    signal,
  });
  return res.ok ? parseYoudaoDict((await res.json()) as YoudaoDictJson) : {};
}

/**
 * 单词的词典信息：音标、双语例句、按词性的义项、原形。失败返回空对象，不影响翻译。
 * 只有英文单词查这本词典；关掉有道时也不取，免得还在请求它的服务器。
 * 变形词（environments、went）有道常常不给音标：用原形的音标，并标明是哪个词的（phoneticOf）。
 */
export async function dictionaryExtras(text: string): Promise<DictInfo> {
  const word = text.trim();
  if (!isSingleWord(word) || settings().disabledProviders.includes("youdao")) return {};
  const signal = AbortSignal.timeout(6000);
  try {
    const info = await fetchYoudaoDict(word, signal);
    const { lemma } = info;
    if (info.phonetic || !lemma || lemma.toLowerCase() === word.toLowerCase()) return info;
    const { phonetic } = await fetchYoudaoDict(lemma, signal).catch((): DictInfo => ({}));
    return phonetic ? { ...info, phonetic, phoneticOf: lemma } : info;
  } catch {
    return {};
  }
}

/** 有道免 key 翻译：表单 inputtext / AUTO，响应是整页 HTML，从 id="translateResult" 的 <li> 里取译文 */
async function freeYoudao(text: string): Promise<ProviderResult> {
  const res = await fetch("https://m.youdao.com/translate", {
    method: "POST",
    headers: {
      // 移动端 Safari 的请求头集：缺少时可能被风控拦截
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      "User-Agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
      "Content-Type": "application/x-www-form-urlencoded",
      Dnt: "1",
      Origin: "https://m.youdao.com",
      Referer: "https://m.youdao.com/translate",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-User": "?1",
      "Upgrade-Insecure-Requests": "1",
    },
    body: youdaoBody(text.trim()),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = (await res.text()).match(/id="translateResult">\s*<li>([\s\S]*?)<\/li>/)?.[1] ?? "";
  const dst = decodeHtmlEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim();
  if (!dst) throw new Error("no-translation");
  return { lines: [{ text: dst }] };
}
const youdaoBody = (q: string) => `inputtext=${encodeURIComponent(q)}&type=AUTO`;

const youdao: Provider = {
  id: "youdao",
  label: "有道",
  run: async (text) => (await officialYoudao(text)) ?? freeYoudao(text),
};

// ---------- AI ----------

/**
 * 这次查询用哪套提示词：单词（含中文词语）用单词提示词，短语、句子、段落用翻译提示词。
 * 和弹框的单词 / 句子排版用同一个判断（termTypeOf），模型的输出格式正好对得上。
 */
export function aiPromptFor(text: string, ai: { prompt: string; sentencePrompt: string }): string {
  return termTypeOf(text) === "word" ? ai.prompt : ai.sentencePrompt;
}

/** OpenAI 兼容接口的流式调用，见 src/ai.ts */
const ai: Provider = {
  id: "ai",
  label: "AI",
  run: (text) => ai.stream!(text, () => {}),
  async stream(text, onDelta, context, signal, progress) {
    const full = await chat({
      system: renderPrompt(aiPromptFor(text, settings().ai), text, context ?? null),
      user: text,
      purpose: "lookup",
      temperature: 0.3,
      onDelta,
      signal,
      ...progress,
    });
    if (!full.trim()) throw new Error("no-entry");
    return { lines: [{ text: full.trim() }] };
  },
};

// ---------- 百度翻译开放平台 ----------
// 需要在设置里填 APP ID 与密钥，签名 MD5(appid + q + salt + 密钥)。
// 出错时 HTTP 仍是 200，错误在 error_code / error_msg。
const BAIDU_ERRORS: Record<string, string> = {
  "52001": "请求超时",
  "52002": "系统错误",
  "52003": "HTTP 401 未授权，请检查 APP ID",
  "54001": "HTTP 401 签名错误，请检查密钥",
  "54003": "访问频率受限",
  "54004": "账户余额不足",
  "58001": "不支持的语言方向",
  "90107": "HTTP 401 认证未通过",
};

export const countChinese = (text: string) => (text.match(/[一-鿿]/g) ?? []).length;
export const countEnglish = (text: string) => (text.match(/[A-Za-z]/g) ?? []).length;

/** 目标语言：中文占优 → 译为英文，否则译为中文（英文/数字为主都按英文处理） */
export const targetLanguage = (text: string): "zh" | "en" => (countChinese(text) * 2 > countEnglish(text) ? "en" : "zh");

export function baiduSign(appId: string, q: string, salt: string, secretKey: string): string {
  return createHash("md5").update(appId + q + salt + secretKey).digest("hex");
}

const baidu: Provider = {
  id: "baidu",
  label: "百度翻译",
  async run(text) {
    const { appId, secretKey } = settings().baidu;
    if (!appId || !secretKey) throw new Error("baidu-not-configured");
    const q = text.trim();
    const to = targetLanguage(q);
    const salt = String(Math.floor(Math.random() * 100000));
    const query = new URLSearchParams({
      q, from: to === "zh" ? "en" : "zh", to, appid: appId, salt, sign: baiduSign(appId, q, salt, secretKey),
    });
    const res = await fetch(`https://fanyi-api.baidu.com/api/trans/vip/translate?${query}`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { error_code?: string; error_msg?: string; trans_result?: { dst: string }[] };
    if (data.error_code && data.error_code !== "52000")
      throw new Error(BAIDU_ERRORS[data.error_code] ?? `${data.error_code} ${data.error_msg ?? ""}`.trim());
    const lines = (data.trans_result ?? []).map((r) => ({ text: r.dst })).filter((l) => l.text);
    if (!lines.length) throw new Error("no-translation");
    return { lines };
  },
};

// ---------- 选源 ----------

const providers: Provider[] = [youdao, baidu, ai];

/**
 * 普通源一次最多能翻的字符数（实测，见下）。
 * - 有道移动版（免 key）接口：请求体超过 2 KB 直接 413，且一次只能翻约 20 句
 *   （更多时后面的句子被静默丢掉，不报错）；500 个汉字编码后约 4.5 KB，所以还要看字节数。
 * - 百度接口按字符数限（5000 字符/次，QPS 限流），实际用不到这么长。
 * 所以统一按 500 个字符封顶，超过的文本只交给 AI（没有截断风险）。
 */
export const ORDINARY_MAX_CHARS = 500;
/** 有道移动版接口的请求体硬上限（字节）；超过就是 413 */
export const ORDINARY_MAX_BODY_BYTES = 2000;

/**
 * 这一段能不能交给这个普通源：字符数不超过 ORDINARY_MAX_CHARS；
 * 有道还要请求体不超过 2 KB（汉字编码后一个字 9 个字节，500 个汉字会超）。
 */
export function fitsOrdinarySource(text: string, id: ProviderId = "youdao"): boolean {
  const q = text.trim();
  return [...q].length <= ORDINARY_MAX_CHARS && (id !== "youdao" || youdaoBody(q).length <= ORDINARY_MAX_BODY_BYTES);
}

/** 有道免 key 接口总是能用；百度要填了 APP ID 与密钥。随机选源只在能用的源里选 */
export function ordinaryReady(id: ProviderId): boolean {
  const { appId, secretKey } = settings().baidu;
  return id !== "baidu" || (!!appId && !!secretKey);
}

export function ordinaryEnabled(id: ProviderId): boolean {
  return id !== "ai" && ordinaryReady(id) && !settings().disabledProviders.includes(id);
}

/** 设置提示和实际查询共用筛选条件。仅查看可用服务时不进行随机选择。 */
export function ordinaryOptions(text: string) {
  const candidates = isLongText(text) ? [] : providers.filter((p) => p.id !== "ai" && fitsOrdinarySource(text, p.id));
  return { needsModel: !candidates.length, available: candidates.filter((p) => ordinaryEnabled(p.id)) };
}

/**
 * 这次查询用哪些源：普通源只随机选一个，AI 始终加入（未配置时报 ai-not-configured）。
 * 超过 20 个词、或没有装得下这段文本的普通源时只调用 AI。每次查询时读取设置，改动对下一次查询生效。
 */
export function activeProviders(text: string): Provider[] {
  const { available } = ordinaryOptions(text);
  return available.length ? [available[Math.floor(Math.random() * available.length)], ai] : [ai];
}

/** 显示排序用：源在设置顺序中的位置（readSettings 保证每个源都在里面） */
export const providerRank = (id: ProviderId) => settings().providerOrder.indexOf(id);
export const providerLabel = (id: ProviderId) => providers.find((p) => p.id === id)!.label;
