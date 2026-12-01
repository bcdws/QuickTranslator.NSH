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
