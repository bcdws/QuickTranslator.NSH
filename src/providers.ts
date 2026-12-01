// 翻译源适配层。
// 旧版对应：DC.Translator.Core/TransApi/BaiduTransApi.cs、YoudaoApi.cs、WorkerApi.cs
// 每个 Provider 把查询文本转成统一的展示模型（释义行）。
// TODO 需要百度的 appKey/appSecret 时走自建 Worker（Backend/translator，直接复用不改）。

export type ProviderId = "youdao" | "baidu" | "ai";

import { createHash } from "crypto";
import { settings as settingsSignal } from "./settings";
import { isLongText } from "./lemma";

import type { CaptureContext } from "./context";
import { renderPrompt } from "./context";

export interface ProviderResult {
  lines: { pos?: string; text: string }[];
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
    signal?: AbortSignal
  ): Promise<ProviderResult>;
}

// 1) 有道翻译（移动版免 key 接口）：POST https://m.youdao.com/translate 表单 inputtext/AUTO，
//    响应是整页 HTML，从 id="translateResult" 的 <li> 里取译文。
//    移植自旧版 DC.Translator.Core/TransApi/YoudaoApi.cs：同样带移动端 UA/Referer/Origin
//    头伪装浏览器（旧版还带了一串登录 Cookie，实测无 Cookie 也返回结果，故不携带）。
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

// 2) AI：OpenAI 兼容 chat/completions 流式（设置里配地址/key/模型，对应旧版 ChatGptService.cs），见 src/ai.ts
// network.hosts 需放行 "*"：端点由用户运行时配置，打包前无法枚举
const ai: Provider = {
  id: "ai",
  label: "AI",
  async run(text) {
    return this.stream!(text, () => {});
  },
  async stream(text, onDelta, context, signal) {
    const { settings } = await import("./settings");
    const { chat } = await import("./ai");
    const full = await chat({
      // 占位符在此填充（旧版 ChatGptService.RenderPrompt）：{word}{context}{app}{title}{url}
      system: renderPrompt(settings().ai.prompt, text, context ?? null),
      user: text,
      purpose: "lookup",
      temperature: 0.3, // 旧版：查词固定 0.3
      onDelta,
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
 * 按设置的顺序、去掉关闭的源（每次查询时读取，设置改动对下一次查询生效）。
 * 超过 10 个词按长文本 / 长句处理：只调用 AI；普通词查有道、百度与 AI。
 */
export function activeProviders(text: string): Provider[] {
  const s = settingsSignal();
  const disabled = new Set<string>(s.disabledProviders);
  const enabled = s.providerOrder
    .map((id) => providers.find((p) => p.id === id))
    .filter((p): p is Provider => !!p && !disabled.has(p.id));
  return isLongText(text) ? enabled.filter((p) => p.id === "ai") : enabled;
}

/** 显示排序用：源在设置顺序中的位置 */
export function providerRank(id: ProviderId): number {
  const i = settingsSignal().providerOrder.indexOf(id);
  return i < 0 ? 99 : i;
}

export function providerLabel(id: ProviderId): string {
  return providers.find((p) => p.id === id)?.label ?? id;
}
