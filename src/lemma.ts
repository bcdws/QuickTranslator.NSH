// 单词原形与分类（旧版 Utils/LemmaParser.cs、Utils/TermType.cs、Utils/Mastery.cs）。

const SINGLE_WORD = /^[A-Za-z][A-Za-z'\-]*$/;
// 兼容旧版提示词的输出格式「buff（原形）」
const LEMMA_LINE = /^([A-Za-z][A-Za-z'\-]*)\s*(?:[（(]\s*原形\s*[)）])?$/;
const CAPITALIZED = /^[A-Z][a-z]+$/;

export function isSingleWord(text: string): boolean {
  return !!text && SINGLE_WORD.test(text.trim());
}

/** 首字母大写的普通单词（句首的 Form）转小写；全大写缩写（API）、混合大小写（iPhone）保持不变 */
export function normalizeWord(word: string): string {
  const w = (word ?? "").trim();
  return CAPITALIZED.test(w) ? w.toLowerCase() : w;
}

/**
 * 从 AI 回复中拆出第一行的原形。
 * 第一行还没输出完整（且回复未结束）时返回 null，需等待更多内容；
 * 否则返回 { lemma（第一行不是单个单词时为 null）, body（去掉原形行后要显示的内容） }。
 */
export function splitLemma(response: string, completed: boolean): { lemma: string | null; body: string } | null {
  const text = response ?? "";
  let start = 0;
  while (start < text.length && /\s/.test(text[start])) start++;
  const newline = text.indexOf("\n", start);
  if (newline < 0 && !completed) return null;
  const end = newline < 0 ? text.length : newline;
  const m = LEMMA_LINE.exec(text.slice(start, end).trim());
  if (!m) return { lemma: null, body: text };
  return { lemma: normalizeWord(m[1]), body: newline < 0 ? "" : text.slice(newline + 1) };
}

// ---------- 分类：单词 / 句子 ----------

export type TermType = "word" | "sentence";

/** 不含空白，且全是 ASCII（英文单词、缩写）或不超过 4 个字（中文词语）的为单词，其余为句子 */
export function termTypeOf(text: string): TermType {
  const t = (text ?? "").trim();
  if (/\s/.test(t)) return "sentence";
  return /^[\x20-\x7e]*$/.test(t) || [...t].length <= 4 ? "word" : "sentence";
}

const SENTENCE_PUNCT = /[.!?;,。！？；，:：]/;

/** 单词或短语、固定搭配：不超过 5 个词、不含句中/句末标点，中文不超过 8 个字（能否生成例句） */
export function isWordOrPhrase(text: string): boolean {
  const t = (text ?? "").trim();
  if (!t) return false;
  if (termTypeOf(t) === "word") return true;
  if (SENTENCE_PUNCT.test(t)) return false;
  const words = t.split(/\s+/).filter(Boolean);
  return /^[\u0000-⹿]*$/.test(t) ? words.length <= 5 && t.length <= 50 : [...t].length <= 8;
}

// ---------- 长文本 ----------

/**
 * 词数：英文按空白分词；中文按字算（不加空格也能判断长短），
 * 但两个字算一个词（中文平均词长约 2 字），否则 20 个字的中文短句就被当成 20 个词了。
 */
export function wordCount(text: string): number {
  const t = (text ?? "").trim();
  if (!t) return 0;
  const cjk = (t.match(/[\u3400-\u9fff\uf900-\ufaff]/g) ?? []).length;
  const rest = t.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, " ");
  const words = rest.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return Math.ceil(cjk / 2) + words;
}

/**
 * 超过 20 个词按长文本 / 长句处理：只调用 AI 翻译。
 * 20 个词以内的句子、短语都交给普通源（实测有道接口在约 20 句以内不会静默截断，
 * 20 个词远没到这个量），再长才交给 AI。
 */
export const LONG_TEXT_WORDS = 20;
export function isLongText(text: string): boolean {
  return wordCount(text) > LONG_TEXT_WORDS;
}

// ---------- 掌握程度 ----------

export type Mastery = "new" | "learning" | "mastered";

/** 复习间隔达到 21 天视为已掌握 */
export const MASTERED_INTERVAL_MINUTES = 21 * 24 * 60;
/** 查过这么多次还没收藏时提示收藏，并列入「常查」 */
export const FREQUENT_LOOKUP_COUNT = 3;

export function masteryOf(mastered: boolean, reviewInterval: number): Mastery {
  if (mastered || reviewInterval >= MASTERED_INTERVAL_MINUTES) return "mastered";
  return reviewInterval > 0 ? "learning" : "new";
}

export const MASTERY_LABEL: Record<Mastery, string> = { new: "新词", learning: "学习中", mastered: "已掌握" };
