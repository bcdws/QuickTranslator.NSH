// AI 用量统计（旧版 Services/TokenUsageService.cs）：只保存在本机 ${dataDir}/token-usage.json，可随时清空。
// 按本地日期、按用途（查词 / 生成例句）记录调用次数与输入、输出 Token；服务没返回用量时按字数估算并计数。
import { signal } from "nsh";
import process from "process";
import { mkdir, readFile, writeFile } from "fs/promises";
import { dirname, join } from "path";

export type AiPurpose = "lookup" | "examples" | "ocr";
export const PURPOSE_LABEL: Record<AiPurpose, string> = { lookup: "查词", examples: "生成例句", ocr: "截图识字" };

export interface TokenUsage {
  requests: number;
  prompt: number;
  completion: number;
  estimated: number;
}

interface UsageData {
  since: number | null;
  /** yyyy-MM-dd → 用途 → 用量 */
  days: Record<string, Partial<Record<AiPurpose, TokenUsage>>>;
}

const empty = (): TokenUsage => ({ requests: 0, prompt: 0, completion: 0, estimated: 0 });
const add = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  requests: a.requests + b.requests,
  prompt: a.prompt + b.prompt,
  completion: a.completion + b.completion,
  estimated: a.estimated + b.estimated,
});

const data = signal<UsageData>({ since: null, days: {} });

function usagePath(): string | null {
  return process.dataDir ? join(process.dataDir, "token-usage.json") : null;
}
export const usageFilePath = () => usagePath() ?? "";

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const path = usagePath();
    if (!path) return;
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(data()));
    } catch {
      /* 统计失败不影响使用 */
    }
  }, 800);
}

export async function loadUsage(): Promise<void> {
  const path = usagePath();
  if (!path) return;
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as UsageData;
    if (raw && typeof raw.days === "object") data.set({ since: raw.since ?? null, days: raw.days });
  } catch {
    /* 没有记录 */
  }
}

/** 按字数估算 Token：中日韩字符每字 1 个，其余每 4 个字符 1 个 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const c of text) {
    if (c.codePointAt(0)! >= 0x2e80) cjk++;
    else other++;
  }
  return cjk + Math.floor((other + 3) / 4);
}

function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function recordUsage(purpose: AiPurpose, prompt: number, completion: number, estimated: boolean, now = Date.now()) {
  const day = dayOf(now);
  data.update((d) => {
    const today = { ...(d.days[day] ?? {}) };
    today[purpose] = add(today[purpose] ?? empty(), { requests: 1, prompt, completion, estimated: estimated ? 1 : 0 });
    // 按天的记录只保留 400 天
    const days = { ...d.days, [day]: today };
    const cutoff = dayOf(now - 400 * 86_400_000);
    for (const k of Object.keys(days)) if (k < cutoff) delete days[k];
    return { since: d.since ?? now, days };
  });
  scheduleSave();
}

export function clearUsage() {
  data.set({ since: null, days: {} });
  scheduleSave();
}

export interface UsageSummary {
  today: TokenUsage;
  last7: TokenUsage;
  last30: TokenUsage;
  all: TokenUsage;
  byPurpose: Record<AiPurpose, TokenUsage>;
  since: number | null;
}

/** 统计摘要（读取处跟踪） */
export function usageSummary(now = Date.now()): UsageSummary {
  const d = data();
  const sumFrom = (days: number) => {
    const from = dayOf(now - (days - 1) * 86_400_000);
    let s = empty();
    for (const [day, v] of Object.entries(d.days)) if (day >= from) for (const u of Object.values(v)) s = add(s, u!);
    return s;
  };
  const byPurpose: Record<AiPurpose, TokenUsage> = { lookup: empty(), examples: empty(), ocr: empty() };
  let all = empty();
  for (const v of Object.values(d.days))
    for (const [p, u] of Object.entries(v)) {
      byPurpose[p as AiPurpose] = add(byPurpose[p as AiPurpose] ?? empty(), u!);
      all = add(all, u!);
    }
  return { today: sumFrom(1), last7: sumFrom(7), last30: sumFrom(30), all, byPurpose, since: d.since };
}
