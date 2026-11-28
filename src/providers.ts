// 翻译源适配层。
// 旧版对应：DC.Translator.Core/TransApi/DictApi.cs、BaiduTransApi.cs、YoudaoApi.cs、WorkerApi.cs
// 每个 Provider 把查询文本转成统一的展示模型（音标 + 释义行 + 可选发音 URL + 例句/近义词）。
// TODO 需要百度的 appKey/appSecret 时走自建 Worker（Backend/translator，直接复用不改）。

export type ProviderId = "dictionary" | "mymemory" | "dictcn" | "youdao" | "baidu" | "ai";

import { createHash } from "crypto";

import type { CaptureContext } from "./context";
import { renderPrompt } from "./context";

export interface ProviderResult {
  phonetic?: string;
  audioUrl?: string;
  lines: { pos?: string; text: string }[];
  examples?: { en: string; zh: string[] }[];
  related?: { word: string; note: string }[];
}

export interface Provider {
  id: ProviderId;
  label: string;
  run(text: string): Promise<ProviderResult>;
  /** 流式源（AI）：增量文本通过 onDelta 交付；返回 Promise 表示流结束。未实现的源 undefined */
  stream?(text: string, onDelta: (delta: string) => void, context?: CaptureContext | null): Promise<ProviderResult>;
}

// 单词/短语（允许字母、空格、连字符、撇号）；长句走机器翻译源
function isWordLike(text: string): boolean {
  return /^[\p{L}\p{M}\s'-]+$/u.test(text) && text.length <= 60;
}

// 1) dictionaryapi.dev：免费英文词典，无需 key
const dictionary: Provider = {
  id: "dictionary",
  label: "词典",
  async run(text) {
    const word = text.trim();
    if (!isWordLike(word)) throw new Error("not-a-word");
    const res = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`
    );
    if (res.status === 404) throw new Error("no-entry");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const entries = await res.json();
    const phonetic: string | undefined =
      entries?.[0]?.phonetic ?? entries?.[0]?.phonetics?.find((p: any) => p.text)?.text;
    const audioUrl: string | undefined = entries?.[0]?.phonetics?.find((p: any) => p.audio)?.audio;
    const lines = entries
      .flatMap((e: any) =>
        (e.meanings ?? []).flatMap((m: any) =>
          (m.definitions ?? []).slice(0, 3).map((d: any) => ({ pos: m.partOfSpeech, text: d.definition }))
        )
      )
      .slice(0, 12);
    if (!lines.length) throw new Error("no-entry");
    return { phonetic, audioUrl, lines };
  },
};

// 2) MyMemory：免费机器翻译 en→zh-CN，无需 key
const mymemory: Provider = {
  id: "mymemory",
  label: "翻译",
  async run(text) {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.trim())}&langpair=en|zh-CN`
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const translated = data?.responseData?.translatedText;
    if (!translated || /MYMEMORY WARNING/i.test(translated)) throw new Error("no-translation");
    return { lines: [{ text: String(translated) }] };
  },
};

// 2b) 有道翻译（移动版免 key 接口）：POST https://m.youdao.com/translate 表单 inputtext/AUTO，
//     响应是整页 HTML，从 id="translateResult" 的 <li> 里取译文。
//     移植自旧版 DC.Translator.Core/TransApi/YoudaoApi.cs：同样带移动端 UA/Referer/Origin
//     头伪装浏览器（旧版还带了一串登录 Cookie，实测无 Cookie 也返回结果，故不携带）。
const youdao: Provider = {
  id: "youdao",
  label: "有道",
  async run(text) {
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
      body: `inputtext=${encodeURIComponent(text.trim())}&type=AUTO`,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    // 旧版正则：id="translateResult">\s*<li>([\s\S]*?)</li>，未命中按无结果处理
    const m = html.match(/id="translateResult">\s*<li>([\s\S]*?)<\/li>/);
    if (!m) throw new Error("no-translation");
    // 旧版 dst 原样保留内嵌 HTML（如 <br> 换行）；纯文本化更稳妥，多余空白合并
    const dst = m[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").trim();
    if (!dst) throw new Error("no-translation");
    return { lines: [{ text: dst }] };
  },
};

// 3) dict.cn 刮削源：没有官方 API，下载 https://dict.cn/search?q=<word> 的整页 HTML，
//    用正则抠出音标/发音/中文释义/英英/例句/近义词。移植自旧版
//    DC.Translator.Core/TransApi/DictApi.cs + WordDefinition.cs（正则逐条对应）。
//    隐患（旧版一直存在）：依赖 dict.cn 页面 HTML 结构，网站改版会失效，需跟着修。
const DICT_CN_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36";

// 旧版 DictApi.Trans 对整页返回做了 Regex.Unescape：页面内嵌数据里有 \uXXXX 转义，
// 这里做等价还原（只处理 \uXXXX，不动正常 HTML；代理对相邻出现时拼接仍正确）。
function unescapeUnicode(s: string): string {
  return s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

// 等价旧版 WordDefinition.Match(content, pattern).Groups[1]：取第一个捕获组，未命中返回 ""
function match1(s: string, re: RegExp): string {
  return s.match(re)?.[1] ?? "";
}

// 等价旧版 GetPureText：去掉连续空白（2 个以上）与所有 HTML 标签
function pureText(s: string): string {
  return s.replace(/(\s{2,})|(<\/?.*?>)/g, "").trim();
}

// 解析词性分组："<span>词性</span> … <ol slider="n">…<li>释义</li>…</ol>"
function parseGroupedMeanings(block: string, liRe: RegExp): { pos?: string; text: string }[] {
  const lines: { pos?: string; text: string }[] = [];
  for (const part of block.matchAll(/<span>([\s\S]*?)<\/span>[\s\S]*?<ol slider="\d">([\s\S]*?)<\/ol>/g)) {
    const pos = pureText(part[1]);
    const meanings = [...part[2].matchAll(liRe)].map((m) => pureText(m[1]));
    if (meanings.length) lines.push({ pos, text: meanings.join("；") });
  }
  return lines;
}

const dictcn: Provider = {
  id: "dictcn",
  label: "词典·dict.cn",
  async run(text) {
    const word = text.trim();
    if (!isWordLike(word)) throw new Error("not-a-word");
    // 旧版：3s 超时、非 200 按无结果处理；NSH fetch 为运行时实现，超时暂不单设
    const res = await fetch(`https://dict.cn/search?q=${encodeURIComponent(word)}`, {
      headers: { "User-Agent": DICT_CN_UA },
    });
    if (!res.ok) throw new Error(res.status === 404 ? "no-entry" : `HTTP ${res.status}`);
    const html = unescapeUnicode(await res.text());

    // —— 音标与发音（对应 ParsePhonetic）——
    const phoneticBlock = match1(html, /"phonetic">[\s\S]*?<span>美([\s\S]*?)<\/span>/);
    const phonetic = match1(phoneticBlock, />\[([\s\S]*?)\]<\/bdo>/) || undefined;
    const audioPath = match1(html, /fsound" naudio="([\s\S]*?)" title="女生版发音">/);
    // 发音优先 dict.cn 女声；缺失时退回有道 dictvoice（旧版对所有词都用有道兜底）
    const audioUrl = audioPath
      ? `https://audio.dict.cn/${audioPath}`
      : `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}`;

    // —— 中文释义（对应 ParseDetailMeaning）——
    const lines: { pos?: string; text: string }[] = [];
    let detail = match1(html, /<div class="layout detail">([\s\S]*?)<\/div>/);
    if (detail) {
      // 中文释义 li 里是纯文本（\S*）；英英/例句的 li 可能含标签，用 [\s\S]* 再清标签
      lines.push(...parseGroupedMeanings(detail, /<li>(\S*)<\/li>/g));
    } else {
      // 短语页没有 layout detail，退回 basic 块：<span>词性</span>…<strong>释义</strong>
      detail = match1(html, /<div class="basic clearfix">([\s\S]*?)<\/div>/);
      for (const part of detail.matchAll(
        /<span>([\s\S]*?)<\/span>[\s\S]*?<strong>([\s\S]*?)<\/strong>/g
      )) {
        lines.push({ pos: pureText(part[1]), text: pureText(part[2]) });
      }
    }

    // —— 英英释义（对应 ParseEnMeaning）——
    const en = parseGroupedMeanings(
      match1(html, /<div class="layout en">([\s\S]*?)<\/div>/),
      /<li>([\s\S]*?)<\/li>/g
    );
    for (const l of en) lines.push({ pos: l.pos ? `${l.pos}·英英` : "英英", text: l.text });

    // —— 例句（对应 ParseExamples）：<b>英文例句</b> … <ol>…<li>中文翻译</li>…</ol> ——
    const examples: { en: string; zh: string[] }[] = [];
    const sortBlock = match1(html, /<div class="layout sort">([\s\S]*?)<h3>/);
    for (const part of sortBlock.matchAll(/<b>([\s\S]*?)<\/b>[\s\S]*?<ol slider="\d">([\s\S]*?)<\/ol>/g)) {
      const enSentence = pureText(part[1]);
      const zh = [...part[2].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => pureText(m[1]));
      if (enSentence && zh.length) examples.push({ en: enSentence, zh });
    }

    // —— 近义词/变形（对应 ParseWordMatch）——
    const related: { word: string; note: string }[] = [];
    const annoBlock = match1(html, /<div class="layout anno">([\s\S]*?)<h3>/);
    for (const part of annoBlock.matchAll(/<li>\s*?<a[^>]*?>([\s\S]*?)<\/a>([\s\S]*?)<\/li>/g)) {
      const w = pureText(part[1]);
      if (w) related.push({ word: w, note: pureText(part[2]) });
    }

    if (!lines.length) throw new Error("no-entry");
    return { phonetic, audioUrl, lines, examples, related };
  },
};


// 4) AI：OpenAI 兼容 chat/completions 流式（设置里配地址/key/模型，对应旧版 ChatGptService.cs）
// network.hosts 需放行 "*"：端点由用户运行时配置，打包前无法枚举
const ai: Provider = {
  id: "ai",
  label: "AI",
  async run(text) {
    // 非流式兜底：走同一请求收完整文本（不支持读流的实现路径）
    return this.stream!(text, () => {});
  },
  async stream(text, onDelta, context) {
    const { settings } = await import("./settings");
    const { endpoint, apiKey, model, prompt } = settings().ai;
    if (!endpoint) throw new Error("ai-not-configured");
    const systemPrompt = renderPrompt(prompt, text, context ?? null);
    const url = endpoint.replace(/\/+$/, "") + "/chat/completions";
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages: [
          // 占位符在此填充（旧版 ChatGptService.RenderPrompt）：{word}{context}{app}{title}{url}
          { role: "system", content: systemPrompt },
          { role: "user", content: text },
        ],
        stream: true,
        temperature: 0.3, // 旧版 ChatGptService.cs：查词固定 0.3
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
    }
    if (!res.body) throw new Error("no-body");

    // SSE 解析（对应旧版 ChatGptService.ParseSseLine：data: 前缀、[DONE] 结束、choices[0].delta.content）
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    let streamError: string | undefined;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          const chunk = JSON.parse(payload);
          if (chunk.error) {
            streamError = chunk.error.message ?? String(chunk.error);
            continue;
          }
          const delta = chunk.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta) {
            full += delta;
            onDelta(delta);
          }
        } catch {
          // 不完整或非 JSON 行：忽略（SSE 允许注释/空行）
        }
      }
    }
    if (streamError) throw new Error(streamError);
    if (!full.trim()) throw new Error("no-entry");
    // AI 结果没有词性/例句结构：整体作为一条释义行展示
    return { lines: [{ text: full.trim() }] };
  },
};

// 5) 百度翻译开放平台（旧版 BaiduTransApi.cs）：需要在设置里填 APP ID 与密钥。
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
    const zhFirst = countChinese(q) > countEnglish(q);
    const from = zhFirst ? "zh" : "en";
    const to = zhFirst ? "en" : "zh";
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

// 当前启用的翻译源（dict.cn 放最前：单词查询内容最全；长句时它快速抛 not-a-word 落到机翻）
// nsh.json 的 network.hosts 已放行：dict.cn、audio.dict.cn、dict.youdao.com（发音兜底）、
// m.youdao.com（有道免 key 翻译）等本文件用到的域。AI 放最后（流式，未配置时报 ai-not-configured）
export const providers: Provider[] = [dictcn, dictionary, mymemory, youdao, baidu, ai];
