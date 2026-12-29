// 用 GitHub 私有仓库同步词库（旧版用自建 Worker + 账号，NSH 版改为用户自己的私有仓库）：
// 仓库里一个文件 quick-translator/library.json，经 GitHub Contents API 读写；
// 上传时带上读到的 sha，别处同时改过（409 / 422）就重新读取、合并后再传。
// Token 只需要这个仓库的 Contents 读写权限（fine-grained token），只发给 api.github.com。
import { Buffer } from "buffer";
import type { LibraryData } from "../store/library";

export const SYNC_PATH = "quick-translator/library.json";
const API = "https://api.github.com";

export interface SyncTarget {
  repo: string; // owner/name
  token: string;
  branch: string; // 空 = 默认分支
}

export class SyncError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

function headers(t: SyncTarget, accept = "application/vnd.github+json"): Record<string, string> {
  return {
    Accept: accept,
    Authorization: `Bearer ${t.token.trim()}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "QuickTranslator-Sync",
  };
}

export function parseRepo(repo: string): string | null {
  const m = /^\s*(?:https?:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?\s*$/.exec(repo ?? "");
  return m && m[2] !== "." && m[2] !== ".." ? `${m[1]}/${m[2]}` : null;
}

function explain(status: number, body: string): string {
  if (status === 401) return "Token 无效或已过期";
  if (status === 403) return /rate limit/i.test(body) ? "访问太频繁，稍后再试" : "Token 没有这个仓库的读写权限";
  if (status === 404) return "找不到仓库（检查仓库名，或 Token 是否有权访问）";
  return `GitHub 返回 ${status}，请稍后再试`;
}

/** 检查仓库：存在、私有、Token 可写 */
export async function checkRepo(t: SyncTarget, signal?: AbortSignal): Promise<{ fullName: string; defaultBranch: string }> {
  const repo = parseRepo(t.repo);
  if (!repo) throw new SyncError("仓库格式应为「用户名/仓库名」");
  if (!t.token.trim()) throw new SyncError("请填写 Token");
  const res = await fetch(`${API}/repos/${repo}`, { headers: headers(t), signal });
  const body = await res.text();
  if (!res.ok) throw new SyncError(explain(res.status, body), res.status);
  const info = JSON.parse(body) as { full_name: string; private: boolean; default_branch: string; permissions?: { push?: boolean } };
  if (info.private !== true) throw new SyncError("这是公开仓库：收藏和查词记录会被所有人看到，请换一个私有仓库");
  if (info.permissions && info.permissions.push === false) throw new SyncError("Token 只有读取权限，需要 Contents 读写");
  if (info.full_name?.toLowerCase() !== repo.toLowerCase()) throw new SyncError("仓库名称已变更，请重新填写并测试连接");
  // Contents 接口的 404 无法区分「还没有词库」与「选错了分支」。
  const branch = t.branch.trim();
  if (branch && branch !== info.default_branch) {
    const ref = await fetch(`${API}/repos/${repo}/branches/${encodeURIComponent(branch)}`, { headers: headers(t), signal });
    if (ref.status === 404) throw new SyncError("找不到指定分支，请检查分支名称或留空使用默认分支");
    if (!ref.ok) throw new SyncError(explain(ref.status, await ref.text()), ref.status);
  }
  return { fullName: info.full_name, defaultBranch: info.default_branch };
}

/** 读取仓库里的词库；还没有时返回 null */
export async function readRemote(t: SyncTarget, signal?: AbortSignal): Promise<{ data: LibraryData; sha: string } | null> {
  const repo = parseRepo(t.repo)!;
  const ref = t.branch.trim() ? `?ref=${encodeURIComponent(t.branch.trim())}` : "";
  const url = `${API}/repos/${repo}/contents/${SYNC_PATH}${ref}`;
  const res = await fetch(url, { headers: headers(t), signal });
  if (res.status === 404) return null;
  const body = await res.text();
  if (!res.ok) throw new SyncError(explain(res.status, body), res.status);
  const meta = JSON.parse(body) as { sha: string; content?: string; encoding?: string };
  let text: string;
  if (meta.content && meta.encoding === "base64") {
    text = Buffer.from(meta.content.replace(/\s/g, ""), "base64").toString("utf8");
  } else {
    // 超过 1MB 的文件 content 为空：改取原始内容
    const raw = await fetch(url, { headers: headers(t, "application/vnd.github.raw+json"), signal });
    if (!raw.ok) throw new SyncError(explain(raw.status, await raw.text()), raw.status);
    text = await raw.text();
  }
  try {
    return { data: JSON.parse(text) as LibraryData, sha: meta.sha };
  } catch {
    throw new SyncError("仓库里的同步文件损坏，无法读取");
  }
}

/** 写入词库；sha 为读取时的版本（新建时不给）。sha 过期时抛出 status 409 */
export async function writeRemote(t: SyncTarget, data: LibraryData, sha: string | undefined, message: string, signal?: AbortSignal): Promise<string> {
  const repo = parseRepo(t.repo)!;
  const res = await fetch(`${API}/repos/${repo}/contents/${SYNC_PATH}`, {
    method: "PUT",
    signal,
    headers: { ...headers(t), "Content-Type": "application/json" },
    body: JSON.stringify({
      message,
      content: Buffer.from(JSON.stringify(data), "utf8").toString("base64"),
      ...(sha ? { sha } : {}),
      ...(t.branch.trim() ? { branch: t.branch.trim() } : {}),
    }),
  });
  const body = await res.text();
  if (res.status === 409 || (res.status === 422 && /sha/i.test(body))) throw new SyncError("conflict", 409);
  if (!res.ok) throw new SyncError(explain(res.status, body), res.status);
  return (JSON.parse(body) as { content: { sha: string } }).content.sha;
}
