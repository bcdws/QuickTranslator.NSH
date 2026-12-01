// 取到的是网址或文件路径时不翻译（旧版 Utils/LinkDetector.cs 的识别规则）。只看整段文本：一段话中间含网址仍然翻译。

const unquote = (t: string) => (t ?? "").trim().replace(/^["']+|["']+$/g, "").trim();

/** 整段文本是 http/https 网址（或 www. 开头）时返回网址；主机名须含点或为 localhost */
export function getUrl(text: string): string | null {
  let target = unquote(text);
  if (!target || /\s/.test(target)) return null;
  if (/^www\./i.test(target)) target = "http://" + target;
  try {
    const u = new URL(target);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.includes(".") || u.hostname === "localhost" || u.hostname === "127.0.0.1" ? u.href : null;
  } catch {
    return null;
  }
}

/** 本地盘符开头的绝对路径（可含 %APPDATA% 等环境变量、两端引号） */
export function getPathCandidate(text: string): string | null {
  const target = unquote(text);
  if (!target || target.includes("\n")) return null;
  if (!/^(%[A-Za-z_]+%|[a-zA-Z]:[\\/])/.test(target) || /[<>|"?*]/.test(target.slice(2))) return null;
  return target.replace(/\//g, "\\");
}

/** 整段是网址或文件路径：取词时不翻译 */
export function isLinkOrPath(text: string): boolean {
  return getUrl(text) !== null || getPathCandidate(text) !== null;
}

// ---------- 句子里的网址 / 路径：送翻译前换成占位符，结果回来再换回去 ----------
// 翻译源大多会原样保留网址，但不可靠（有道把 config.json 译成了 config.Json）。
// 占位符用 {0}{1}…：实测有道、模型都原样保留（⟦0⟧ 这类会被丢掉）。

// 网址：http(s):// 或 www. 开头，到空白或中文标点为止
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"'，。；！？、（）【】「」]+/gi;
// 路径：盘符或 %VAR% 开头；中间的目录名可以含空格（C:\Program Files\App\），最后一段不含空格
const PATH_SEG = `[^\\\\/\\s:*?"<>|，。；！？、]+`;
const PATH_IN_TEXT = new RegExp(
  `(?:\\b[A-Za-z]:|%[A-Za-z_]+%)[\\\\/](?:${PATH_SEG}(?: ${PATH_SEG})*[\\\\/])*(?:${PATH_SEG})?`,
  "g"
);
/** 句末标点不算网址 / 路径的一部分；网址里没配对的右括号也不算 */
function trimTail(s: string): string {
  let t = s.replace(/[.,;:!?'"]+$/, "");
  while (t.endsWith(")") && (t.match(/\(/g)?.length ?? 0) < (t.match(/\)/g)?.length ?? 0)) t = t.slice(0, -1);
  return t;
}

export interface MaskedText {
  /** 网址 / 路径换成 {0}{1}… 之后的文本 */
  masked: string;
  /** 换掉的原文，下标即占位符编号 */
  links: string[];
  /** 把翻译结果里的占位符换回原文（{ 0 } 这类加了空格的也认） */
  restore: (text: string) => string;
}

/** 文本里本来就有 {数字} 时不替换（代码片段等），以免还原时弄混 */
export function maskLinks(text: string): MaskedText {
  const links: string[] = [];
  const none: MaskedText = { masked: text, links, restore: (t) => t };
  if (!text || /\{\s*\d+\s*\}/.test(text)) return none;
  const take = (m: string) => {
    const core = trimTail(m);
    if (!core || /^(?:https?:\/\/|www\.)$/i.test(core)) return m;
    links.push(core);
    return `{${links.length - 1}}${m.slice(core.length)}`;
  };
  const masked = text.replace(URL_IN_TEXT, take).replace(PATH_IN_TEXT, (m) => (/^\{\d+\}/.test(m) ? m : take(m)));
  if (!links.length) return none;
  return {
    masked,
    links,
    restore: (t) => t.replace(/\{\s*(\d+)\s*\}/g, (m, i) => links[Number(i)] ?? m),
  };
}
