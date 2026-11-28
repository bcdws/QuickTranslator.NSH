// 取到的是网址或文件路径时直接打开（旧版 Utils/LinkDetector.cs）。只看整段文本：一段话中间含网址仍然翻译。
import { openUrl } from "nsh";
import { run } from "process";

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

/** 本地盘符开头的绝对路径（可含 %APPDATA% 等环境变量、两端引号）；是否存在由打开时检查 */
export function getPathCandidate(text: string): string | null {
  const target = unquote(text);
  if (!target || target.includes("\n")) return null;
  if (!/^(%[A-Za-z_]+%|[a-zA-Z]:[\\/])/.test(target) || /[<>|"?*]/.test(target.slice(2))) return null;
  return target.replace(/\//g, "\\");
}

/** 文件或文件夹存在时在资源管理器中找到它（不运行），返回是否打开了 */
export async function revealPath(path: string): Promise<boolean> {
  // cmd 展开 %VAR% 并检查是否存在（explorer 自己的退出码不可靠，所以分两步）
  const check = await run("cmd.exe", ["/c", "if", "exist", path, "(exit", "0)", "else", "(exit", "1)"], {
    timeoutMs: 5000,
  }).catch(() => null);
  if (!check || check.code !== 0) return false;
  run("cmd.exe", ["/c", "explorer", `/select,${path}`], { timeoutMs: 8000 }).catch(() => {});
  return true;
}

/** 按设置打开网址或路径；返回 true 表示已处理（不再翻译） */
export async function openIfLink(text: string): Promise<boolean> {
  const url = getUrl(text);
  if (url) {
    const r = await openUrl(url).catch(() => ({ opened: false }));
    return r.opened;
  }
  const path = getPathCandidate(text);
  if (path) return revealPath(path);
  return false;
}
