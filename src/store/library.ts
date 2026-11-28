// 本地词库：收藏、查词记录、复习进度与每日复习次数，保存在 ${dataDir}/library.json。
// 旧版这些数据在 Cloudflare Worker（words / lookups / reviews / review_days 表）并同步到本地 stars-sync.json；
// NSH 版只保留本地存储：单词不区分大小写（键为小写），同一个词再次收藏时保留最新的上下文。
// 读失败（权限/被占用/IO）时绝不写盘：宁可这次的新收藏不保存，也不能拿空词库覆盖用户已有的收藏。
// 文件损坏时保留原文，第一次写盘前先备份成 library.json.bak。
// 信号私有，页面通过下面导出的函数读写（Coding Guides「State ownership」）。
import { signal } from "nsh";
import process from "process";
import { mkdir, readFile, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { FREQUENT_LOOKUP_COUNT, masteryOf, termTypeOf, type Mastery, type TermType } from "../lemma";

export interface ReviewProgress {
  intervalMinutes: number;
  ease: number;
  reps: number;
  lapses: number;
  /** 下次复习时间（毫秒） */
  dueAt: number;
  lastReviewAt: number;
}

export interface Star {
  word: string;
  pronounce: string;
  explain: string;
  termType: TermType;
  /** 收藏时的上下文（所在句子，或长文中选词时的整段原文）与来源 */
  context: string;
  app: string;
  title: string;
  url: string;
  /** AI 生成的例句（英文一行 + 中文一行，例句之间空行） */
  examples: string;
  createdAt: number;
  updatedAt: number;
  /** 手动标记的已掌握（不再出现在复习中） */
  mastered: boolean;
  /** 复习进度；从未复习过为 null（新词） */
  review: ReviewProgress | null;
}

export interface LookupRecord {
  id: number;
  word: string;
  context: string;
  app: string;
  title: string;
  createdAt: number;
}

export interface LibraryData {
  version: 1;
  stars: Star[];
  lookups: LookupRecord[];
  /** 本地日期 yyyy-MM-dd → 当天复习次数（连续复习天数） */
  reviewDays: Record<string, number>;
  /** 删除记录：单词键 → 删除时间（同步时让其他电脑也删掉；重新收藏晚于它则保留） */
  deleted: Record<string, number>;
}

const EMPTY: LibraryData = { version: 1, stars: [], lookups: [], reviewDays: {}, deleted: {} };
/** 查词记录上限（超过时丢弃最早的） */
const MAX_LOOKUPS = 20000;

const data = signal<LibraryData>(EMPTY);
const loaded = signal(false);
/** 最近一次读词库失败的原因（收藏页顶部提示；此时不会写盘，避免覆盖磁盘上的词库） */
export const libraryLoadError = signal("");

/** 内存里的词库是否可信：成功读过磁盘或确认本来没有文件。读失败时为 false */
let trusted = false;
/** 读到但解析失败的原文件内容：第一次写盘前先备份成 library.json.bak */
let corruptText: string | null = null;

export const keyOf = (word: string) => word.trim().toLowerCase();

// ---------- 读取 ----------

/** 是否已从磁盘读完（读完之前列表显示占位） */
export const libraryLoaded = () => loaded();
/** 全部收藏，最新收藏在前（读取处跟踪） */
export const allStars = () => data().stars;
export const starOf = (word: string): Star | undefined => {
  const k = keyOf(word);
  return data().stars.find((s) => keyOf(s.word) === k);
};
export const isStarred = (word: string) => !!word && !!starOf(word);
export const allLookups = () => data().lookups;
export const lookupsOf = (word: string): LookupRecord[] => {
  const k = keyOf(word);
  return data().lookups.filter((l) => keyOf(l.word) === k);
};
export const lookupCount = (word: string) => lookupsOf(word).length;
export const reviewDays = () => data().reviewDays;

export function masteryOfStar(s: Star): Mastery {
  return masteryOf(s.mastered, s.review?.intervalMinutes ?? 0);
}

/** 常查未收藏：查过 3 次以上、还没收藏的词，查得多的在前 */
export function frequentUnstarred(): { word: string; count: number; lastAt: number }[] {
  const starred = new Set(data().stars.map((s) => keyOf(s.word)));
  const counts = new Map<string, { word: string; count: number; lastAt: number }>();
  for (const l of data().lookups) {
    const k = keyOf(l.word);
    if (starred.has(k)) continue;
    const e = counts.get(k) ?? { word: l.word, count: 0, lastAt: 0 };
    e.count++;
    e.lastAt = Math.max(e.lastAt, l.createdAt);
    counts.set(k, e);
  }
  return [...counts.values()]
    .filter((e) => e.count >= FREQUENT_LOOKUP_COUNT)
    .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
}

// ---------- 写入 ----------

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> = Promise.resolve();

function libraryPath(): string | null {
  return process.dataDir ? join(process.dataDir, "library.json") : null;
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saving = saving.then(flush).catch((e) => console.log(`[library] 保存失败：${String((e as Error)?.message ?? e)}`));
  }, 500);
}

async function flush(): Promise<void> {
  const path = libraryPath();
  if (!path) return;
  // 读失败过：这次运行不知道磁盘上有什么，写下去就是整份覆盖——跳过，等下次能读时再说
  if (!trusted && corruptText === null) return;
  const backup = corruptText;
  await mkdir(dirname(path), { recursive: true });
  if (backup !== null) {
    await writeFile(`${path}.bak`, backup).catch(() => {});
    if (corruptText === backup) corruptText = null;
  }
  await writeFile(path, JSON.stringify(data()));
}

/** 立即落盘（退出前） */
export function flushLibrary(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  saving = saving.then(flush).catch(() => {});
  return saving;
}

const revision = signal(0);
/** 本机改动计数（自动同步据此判断有没有要上传的） */
export const libraryRevision = () => revision();

function mutate(fn: (d: LibraryData) => LibraryData) {
  data.set(fn(data()));
  revision.update((r) => r + 1);
  scheduleSave();
}

/** 同步用：当前词库的快照 */
export const librarySnapshot = (): LibraryData => data();

/** 同步用：换成合并后的词库（不算本机改动） */
export function applySyncedLibrary(next: LibraryData): void {
  data.set(next);
  scheduleSave();
}

const errorCode = (e: unknown) => (e as { code?: unknown } | null)?.code;
/** 文件不存在：优先看 code；有些运行环境/测试替身只保留 message，补一个兜底 */
const isNotFound = (e: unknown) => {
  if (errorCode(e) === "ENOENT") return true;
  return /ENOENT|no such file/i.test(String((e as Error)?.message ?? e));
};

export async function loadLibrary(): Promise<void> {
  const path = libraryPath();
  if (!path) {
    loaded.set(true);
    return;
  }
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    loaded.set(true);
    if (isNotFound(e)) {
      // 第一次运行：本来就没有文件，之后可以正常写
      trusted = true;
      return;
    }
    const msg = `读取词库失败：${String((e as Error)?.message ?? e)}；本次改动不会保存`;
    libraryLoadError.set(msg);
    console.log(`[library] ${msg}`);
    return;
  }
  try {
    const raw = JSON.parse(text) as Partial<LibraryData>;
    data.set({
      version: 1,
      stars: Array.isArray(raw.stars) ? raw.stars.filter((s) => s && typeof s.word === "string") : [],
      lookups: Array.isArray(raw.lookups) ? raw.lookups.filter((l) => l && typeof l.word === "string") : [],
      reviewDays: typeof raw.reviewDays === "object" && raw.reviewDays ? raw.reviewDays : {},
      deleted: typeof raw.deleted === "object" && raw.deleted ? raw.deleted : {},
    });
    trusted = true;
    libraryLoadError.set("");
  } catch (e) {
    // 文件损坏：本次按空词库运行，但保留原文件（第一次写盘前先备份成 library.json.bak）
    corruptText = text;
    const msg = `词库文件损坏：${String((e as Error)?.message ?? e)}`;
    libraryLoadError.set(msg);
    console.log(`[library] ${msg}`);
  }
  loaded.set(true);
}

export interface StarInput {
  word: string;
  pronounce?: string;
  explain?: string;
  context?: string;
  app?: string;
  title?: string;
  url?: string;
}

function withoutKeys(map: Record<string, number>, keys: string[]): Record<string, number> {
  if (!keys.some((k) => k in map)) return map;
  const next = { ...map };
  for (const k of keys) delete next[k];
  return next;
}

/** 收藏（已收藏时更新释义与上下文，保留复习进度与例句），移到列表最前 */
export function addStar(input: StarInput): Star {
  const now = Date.now();
  const existing = starOf(input.word);
  const star: Star = {
    word: existing?.word ?? input.word.trim(),
    pronounce: input.pronounce || existing?.pronounce || "",
    explain: input.explain || existing?.explain || "",
    termType: termTypeOf(input.word),
    context: input.context || existing?.context || "",
    app: input.context ? input.app ?? "" : existing?.app ?? input.app ?? "",
    title: input.context ? input.title ?? "" : existing?.title ?? input.title ?? "",
    url: input.url || existing?.url || "",
    examples: existing?.examples ?? "",
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    mastered: existing?.mastered ?? false,
    review: existing?.review ?? null,
  };
  const k = keyOf(star.word);
  mutate((d) => ({ ...d, stars: [star, ...d.stars.filter((s) => keyOf(s.word) !== k)], deleted: withoutKeys(d.deleted, [k]) }));
  return star;
}

/** 删除收藏，返回被删的（撤销时原样放回） */
export function removeStars(words: string[]): Star[] {
  const keys = new Set(words.map(keyOf));
  const removed = data().stars.filter((s) => keys.has(keyOf(s.word)));
  const now = Date.now();
  if (removed.length)
    mutate((d) => ({
      ...d,
      stars: d.stars.filter((s) => !keys.has(keyOf(s.word))),
      deleted: { ...d.deleted, ...Object.fromEntries(removed.map((s) => [keyOf(s.word), now])) },
    }));
  return removed;
}

/** 撤销删除：按收藏时间放回原位 */
export function restoreStars(stars: Star[]): void {
  if (!stars.length) return;
  const keys = new Set(stars.map((s) => keyOf(s.word)));
  mutate((d) => ({
    ...d,
    deleted: withoutKeys(d.deleted, [...keys]),
    // 修改时间改成现在：已同步出去的删除记录不会再把它删掉
    stars: [...d.stars.filter((s) => !keys.has(keyOf(s.word))), ...stars.map((s) => ({ ...s, updatedAt: Date.now() }))].sort((a, b) => b.createdAt - a.createdAt),
  }));
}

export function setMastered(words: string[], mastered: boolean): void {
  const keys = new Set(words.map(keyOf));
  const now = Date.now();
  mutate((d) => ({
    ...d,
    stars: d.stars.map((s) => (keys.has(keyOf(s.word)) ? { ...s, mastered, updatedAt: now } : s)),
  }));
}

export function patchStar(word: string, patch: Partial<Omit<Star, "word">>): void {
  const k = keyOf(word);
  mutate((d) => ({
    ...d,
    stars: d.stars.map((s) => (keyOf(s.word) === k ? { ...s, ...patch, updatedAt: Date.now() } : s)),
  }));
}

/** 记录一次查词，返回这个词累计的查询次数 */
export function recordLookup(word: string, ctx?: { context?: string; app?: string; title?: string }): number {
  const w = word.trim();
  if (!w) return 0;
  const last = data().lookups.at(-1);
  const record: LookupRecord = {
    id: (last?.id ?? 0) + 1,
    word: w,
    context: ctx?.context ?? "",
    app: ctx?.app ?? "",
    title: ctx?.title ?? "",
    createdAt: Date.now(),
  };
  mutate((d) => {
    const lookups = [...d.lookups, record];
    return { ...d, lookups: lookups.length > MAX_LOOKUPS ? lookups.slice(-MAX_LOOKUPS) : lookups };
  });
  return lookupCount(w);
}

export function bumpReviewDay(day: string): void {
  mutate((d) => ({ ...d, reviewDays: { ...d.reviewDays, [day]: (d.reviewDays[day] ?? 0) + 1 } }));
}

/** 测试用：直接替换整个词库 */
export function __setLibraryForTest(next: Partial<LibraryData>): void {
  data.set({ ...EMPTY, ...next });
  loaded.set(true);
}
