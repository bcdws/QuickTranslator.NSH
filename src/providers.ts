// 翻译源适配层。
// 旧版对应：DC.Translator.Core/TransApi/BaiduTransApi.cs、YoudaoApi.cs、WorkerApi.cs
// 每个 Provider 把查询文本转成统一的展示模型（释义行）。
// TODO 需要百度的 appKey/appSecret 时走自建 Worker（Backend/translator，直接复用不改）。

export type ProviderId = "youdao" | "baidu" | "ai";

import { createHash } from "crypto";
import { settings as settingsSignal } from "./settings";
import { isLongText, isSingleWord, termTypeOf } from "./lemma";
import { posKey, type SenseGroup } from "./senses";

import type { CaptureContext } from "./context";
import { renderPrompt } from "./context";

export interface ProviderResult {
  /** 音标（有道词典给出，其他源没有） */
  phonetic?: string;
  /** 音标其实是这个词（原形）的：查的是变形词、有道只给了原形的音标时 */
  phoneticOf?: string;
  lines: { pos?: string; text: string }[];
  /** 双语例句（有道词典给出，只有英文单词有） */
  examples?: { en: string; zh: string }[];
  /** 词典按词性给出的义项（有道词典，只有英文单词有）：弹框先显示它，模型的义项到了再并进来 */
  senses?: SenseGroup[];
}

/**
 * 词典信息（音标、双语例句、按词性的义项、原形）：有道词典网页接口给出，
 * 和这次随机选中哪个普通源翻译无关，单词查询总是单独取一次。
 */
export interface DictInfo {
  phonetic?: string;
  phoneticOf?: string;
  examples?: { en: string; zh: string }[];
  senses?: SenseGroup[];
  /** 变形词的原形（environments → environment），模型没给原形时收藏、记录用它 */
  lemma?: string;
}

export interface Provider {
  id: ProviderId;
  label: string;
  run(text: string): Promise<ProviderResult>;
  /** 流式源（AI）：增量文本通过 onDelta 交付；返回 Promise 表示流结束。signal 中止请求（窗口关闭）。未实现的源 undefined */
  stream?(
    text: string,
    onDelta: (delta: string) => void,
    context?: CaptureContext | null,
    signal?: AbortSignal,
    /** 进度：服务已响应在等模型（onConnected）、模型在思考正文还没开始（onThinking） */
    progress?: StreamProgress
  ): Promise<ProviderResult>;
}

/** 流式源的进度回调：界面据此显示「等待中」「思考中」 */
export interface StreamProgress {
  /** 服务已响应，在等模型开始输出 */
  onConnected?: () => void;
  onThinking?: () => void;
}

export type ProviderExtras = Pick<ProviderResult, "phonetic" | "phoneticOf" | "examples" | "senses">;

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

// 1) 有道：
//    - 配置了有道智云 appKey/secret（设置「翻译源」）时走官方文本翻译接口，返回词典释义与音标；
//    - 否则走移动版免 key 接口翻译，另用有道词典网页接口补音标；
//    - 未配置官方接口或调用失败时自动退回免 key 接口。
const YOUDAO_DICT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36";

/** 有道智云 v3 签名规则：q 超过 20 个字符时取前 10 + 长度 + 后 10 */
export function youdaoTruncate(q: string): string {
  return q.length <= 20 ? q : `${q.slice(0, 10)}${q.length}${q.slice(-10)}`;
}

export function youdaoSha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

interface YoudaoBasic {
  phonetic?: string;
  "us-phonetic"?: string;
  "uk-phonetic"?: string;
  explains?: string[];
}

/** 有道智云文本翻译（官方接口）：单词返回 basic 里的释义与音标；失败返回 null 交给免 key 接口 */
async function officialYoudao(text: string): Promise<ProviderResult | null> {
  const { appKey, appSecret } = settingsSignal().youdao;
  if (!appKey || !appSecret) return null;
  const q = text.trim();
  const zhTarget = targetLanguage(q) === "zh";
  const salt = String(Date.now());
  const curtime = String(Math.floor(Date.now() / 1000));
  const sign = youdaoSha256(appKey + youdaoTruncate(q) + salt + curtime + appSecret);
  const query =
    `q=${encodeURIComponent(q)}&from=${zhTarget ? "en" : "zh-CHS"}&to=${zhTarget ? "zh-CHS" : "en"}` +
    `&appKey=${encodeURIComponent(appKey)}&salt=${salt}&sign=${sign}&signType=v3&curtime=${curtime}`;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 6000);
  try {
    const res = await fetch(`https://openapi.youdao.com/api?${query}`, { signal: abort.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { errorCode?: string; translation?: string[]; basic?: YoudaoBasic };
    if (data.errorCode !== "0") return null;
    const explains = (data.basic?.explains ?? []).map((t) => t.trim()).filter(Boolean);
    const lines = (explains.length ? explains : data.translation ?? [])
      .map((t) => ({ text: String(t).trim() }))
      .filter((l) => l.text);
    if (!lines.length) return null;
    const b = data.basic;
    const phonetic = zhTarget ? b?.["us-phonetic"] || b?.phonetic || b?.["uk-phonetic"] : undefined;
    return { phonetic, lines };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 弹框里显示的例句条数 */
export const MAX_EXAMPLES = 2;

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
export function parseYoudaoDict(data: YoudaoDictJson): ProviderExtras & { lemma?: string } {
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
export const MAX_DICT_SENSES = 4;

/**
 * 有道词典的释义行 → 按词性分组的义项：
 * 「n. 总结；摘要；概要（summary 的复数）」→ { pos: "n", senses: ["总结", "摘要", "概要"] }。
 * 去掉末尾「（x 的复数）」这类变形说明；「【名】」开头的人名音译不要；同词性合并，每组最多 MAX_DICT_SENSES 条。
 */
export function parseYoudaoSenses(lines: string[]): SenseGroup[] {
  const groups: SenseGroup[] = [];
  for (const raw of lines) {
    const line = plain(raw);
    if (!line || line.startsWith("【名】")) continue;
    const m = line.match(/^([a-z]+)\.\s*(.+)$/i);
    const pos = m ? m[1].toLowerCase() : "";
    const body = (m ? m[2] : line).replace(/[（(]\s*[A-Za-z][A-Za-z' -]*\s*的[^）)]*[）)]\s*$/, "");
    const senses = body
      .split(/[；;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!senses.length) continue;
    const same = groups.find((g) => posKey(g.pos) === posKey(pos));
    if (same) same.senses.push(...senses);
    else groups.push({ pos, senses });
  }
  return groups.map((g) => ({ pos: g.pos, senses: g.senses.slice(0, MAX_DICT_SENSES) }));
}

async function fetchYoudaoDict(word: string, signal: AbortSignal): Promise<YoudaoDictJson | null> {
  const res = await fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}`, {
    headers: { "User-Agent": YOUDAO_DICT_UA, Referer: "https://dict.youdao.com/" },
    signal,
  });
  return res.ok ? ((await res.json()) as YoudaoDictJson) : null;
}

/**
 * 单词的词典信息（有道词典网页接口，免 key）：音标、双语例句、按词性的义项、原形。
 * 与翻译源无关：查单词时总是取一次，即使随机选中的是百度。失败返回空对象，不影响翻译。
 * 变形词（environments、went）有道常常不给音标：用原形的音标，并标明是哪个词的（phoneticOf）。
 */
export async function dictionaryExtras(text: string): Promise<DictInfo> {
  const word = text.trim();
  // 只有英文单词查这本词典；中文词语的拼音、英文译法由模型给
  if (!isSingleWord(word) || targetLanguage(word) !== "zh") return {};
  if (!dictionaryEnabled()) return {};
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 6000);
  try {
    const data = await fetchYoudaoDict(word, abort.signal);
    if (!data) return {};
    const { lemma, ...extras } = parseYoudaoDict(data);
    if (extras.phonetic || !lemma || lemma.toLowerCase() === word.toLowerCase()) return { ...extras, lemma };
    const base = await fetchYoudaoDict(lemma, abort.signal).catch(() => null);
    const phonetic = base ? parseYoudaoDict(base).phonetic : undefined;
    return { ...extras, lemma, phonetic: phonetic ?? extras.phonetic, phoneticOf: phonetic ? lemma : undefined };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 词典信息（音标、双语例句、词性义项、原形）来自有道词典网页接口，属于有道这个源：
 * 关掉有道时不取，免得用户已经关了有道还在请求它的服务器。
 */
export function dictionaryEnabled(): boolean {
  return !settingsSignal().disabledProviders.includes("youdao");
}

/** 有道免 key 翻译：POST https://m.youdao.com/translate 表单 inputtext/AUTO，
 *  响应是整页 HTML，从 id="translateResult" 的 <li> 里取译文。
 *  移植自旧版 DC.Translator.Core/TransApi/YoudaoApi.cs：同样带移动端 UA/Referer/Origin
 *  头伪装浏览器（旧版还带了一串登录 Cookie，实测无 Cookie 也返回结果，故不携带）。 */
async function freeYoudao(text: string): Promise<ProviderResult> {
  const q = text.trim();
  const res = await fetch("https://m.youdao.com/translate", {
    method: "POST",
    headers: {
      // 旧版 YoudaoApi.cs 的请求头集（移动端 Safari）：缺少时可能被风控拦截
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
    body: `inputtext=${encodeURIComponent(q)}&type=AUTO`,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  // 旧版正则：id="translateResult">\s*<li>([\s\S]*?)</li>，未命中按无结果处理
  const m = html.match(/id="translateResult">\s*<li>([\s\S]*?)<\/li>/);
  if (!m) throw new Error("no-translation");
  // 旧版 dst 原样保留内嵌 HTML（如 <br> 换行）；纯文本化更稳妥，多余空白合并
  const dst = decodeHtmlEntities(m[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim();
  if (!dst) throw new Error("no-translation");
  return { lines: [{ text: dst }] };
}

const youdao: Provider = {
  id: "youdao",
  label: "有道",
  async run(text) {
    return (await officialYoudao(text)) ?? freeYoudao(text);
  },
};

/**
 * 这次查询用哪套提示词：单词（含中文词语）用单词提示词，短语、句子、段落用翻译提示词。
 * 和弹框的单词 / 句子排版用同一个判断（termTypeOf），模型的输出格式正好对得上。
 */
export function aiPromptFor(text: string, ai: { prompt: string; sentencePrompt: string }): string {
  return termTypeOf(text) === "word" ? ai.prompt : ai.sentencePrompt;
}

// 2) AI：OpenAI 兼容 chat/completions 流式（设置里配地址/key/模型，对应旧版 ChatGptService.cs），见 src/ai.ts
// network.hosts 需放行 "*"：端点由用户运行时配置，打包前无法枚举
const ai: Provider = {
  id: "ai",
  label: "AI",
  async run(text) {
    return this.stream!(text, () => {});
  },
  async stream(text, onDelta, context, signal, progress) {
    const { settings } = await import("./settings");
    const { chat } = await import("./ai");
    const full = await chat({
      // 占位符在此填充（旧版 ChatGptService.RenderPrompt）：{word}{context}{title}{url}
      system: renderPrompt(aiPromptFor(text, settings().ai), text, context ?? null),
      user: text,
      purpose: "lookup",
      temperature: 0.3, // 旧版：查词固定 0.3
      onDelta,
      onThinking: progress?.onThinking,
      onConnected: progress?.onConnected,
      signal,
    });
    if (!full.trim()) throw new Error("no-entry");
    return { lines: [{ text: full.trim() }] };
  },
};

// 3) 百度翻译开放平台（旧版 BaiduTransApi.cs）：需要在设置里填 APP ID 与密钥。
//    签名 sign = MD5(appid + q + salt + 密钥)；中文多于英文时 zh→en，否则 en→zh。
//    出错时 HTTP 仍是 200，错误在 error_code / error_msg（52003 未授权、54003 频率受限等）。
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

export function countChinese(text: string): number {
  return (text.match(/[一-鿿]/g) ?? []).length;
}
export function countEnglish(text: string): number {
  return (text.match(/[A-Za-z]/g) ?? []).length;
}

/** 目标语言：中文占优 → 译为英文，否则译为中文（英文/数字为主都按英文处理） */
export function targetLanguage(text: string): "zh" | "en" {
  return countChinese(text) * 2 > countEnglish(text) ? "en" : "zh";
}

export function baiduSign(appId: string, q: string, salt: string, secretKey: string): string {
  return createHash("md5").update(appId + q + salt + secretKey).digest("hex");
}

const baidu: Provider = {
  id: "baidu",
  label: "百度翻译",
  async run(text) {
    const { settings } = await import("./settings");
    const { appId, secretKey } = settings().baidu;
    if (!appId || !secretKey) throw new Error("baidu-not-configured");
    const q = text.trim();
    const zhTarget = targetLanguage(q) === "zh";
    const from = zhTarget ? "en" : "zh";
    const to = zhTarget ? "zh" : "en";
    const salt = String(Math.floor(Math.random() * 100000));
    const sign = baiduSign(appId, q, salt, secretKey);
    const url =
      `https://fanyi-api.baidu.com/api/trans/vip/translate?q=${encodeURIComponent(q)}` +
      `&from=${from}&to=${to}&appid=${encodeURIComponent(appId)}&salt=${salt}&sign=${sign}`;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 5000);
    const res = await fetch(url, { signal: abort.signal }).finally(() => clearTimeout(timer));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      error_code?: string;
      error_msg?: string;
      trans_result?: { src: string; dst: string }[];
    };
    if (data.error_code && data.error_code !== "52000")
      throw new Error(BAIDU_ERRORS[data.error_code] ?? `${data.error_code} ${data.error_msg ?? ""}`.trim());
    const lines = (data.trans_result ?? []).map((r) => ({ text: r.dst })).filter((l) => l.text);
    if (!lines.length) throw new Error("no-translation");
    return { lines };
  },
};

// 当前启用的翻译源：有道 + 百度（普通源），AI 始终开启（流式，未配置时报 ai-not-configured）
// nsh.json 的 network.hosts 已放行：m.youdao.com（免 key 翻译）、dict.youdao.com（发音）等域。
export const providers: Provider[] = [youdao, baidu, ai];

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

/** 有道免 key 接口的请求体大小（字节）：encodeURIComponent 已经把非 ASCII 字符算成 %XX 的 3 个字节 */
function youdaoBodyBytes(text: string): number {
  return `inputtext=${encodeURIComponent(text)}&type=AUTO`.length;
}

/**
 * 这一段能不能交给这个普通源：字符数不超过 ORDINARY_MAX_CHARS；
 * 有道还要请求体不超过 2 KB（汉字编码后一个字 9 个字节，500 个汉字会超）。
 */
export function fitsOrdinarySource(text: string, id: ProviderId = "youdao"): boolean {
  const q = text.trim();
  if ([...q].length > ORDINARY_MAX_CHARS) return false;
  return id !== "youdao" || youdaoBodyBytes(q) <= ORDINARY_MAX_BODY_BYTES;
}

/**
 * 这个普通源现在能不能用：有道免 key 接口总是能用；百度要填了 APP ID 与密钥。
 * 随机选源只在这些能用的源里选，否则可能抽到一个必然失败的源（比如未配置的百度）。
 */
export function ordinaryReady(id: ProviderId): boolean {
  if (id !== "baidu") return true;
  const { appId, secretKey } = settingsSignal().baidu;
  return !!appId && !!secretKey;
}

export function ordinaryEnabled(id: ProviderId): boolean {
  return id !== "ai" && ordinaryReady(id) && !settingsSignal().disabledProviders.includes(id);
}

/** 设置提示和实际查询共用筛选条件。仅查看可用服务时不进行随机选择。 */
export function ordinaryOptions(text: string) {
  const candidates = isLongText(text) ? [] : providers.filter((p) => p.id !== "ai" && fitsOrdinarySource(text, p.id));
  return { needsModel: candidates.length === 0, available: candidates.filter((p) => ordinaryEnabled(p.id)) };
}

/**
 * 这次查询用哪些源：普通源（有道 / 百度）只随机选一个，选中哪个就只用哪个翻译，
 * 不再几个源一起查、谁先返回用谁；AI 始终加入（流式，未配置时报 ai-not-configured）。
 * 超过 20 个词、或选中的源装不下这么长的文本（见 fitsOrdinarySource）时只调用 AI。
 * 每次查询时读取设置，设置改动对下一次查询生效。
 */
export function activeProviders(text: string): Provider[] {
  const { available } = ordinaryOptions(text);
  if (!available.length) return [ai];
  return [available[Math.floor(Math.random() * available.length)], ai];
}

/** 显示排序用：源在设置顺序中的位置 */
export function providerRank(id: ProviderId): number {
  const i = settingsSignal().providerOrder.indexOf(id);
  return i < 0 ? 99 : i;
}

export function providerLabel(id: ProviderId): string {
  return providers.find((p) => p.id === id)?.label ?? id;
}
