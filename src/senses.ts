// AI 词义合并：把模型输出的「词性. 释义」按词性并进词典结果，去重并限制数量。
// 词性以词典为准：词典里没有的词性不追加，避免模型把词性标错时污染结果。
export type SenseGroup = { pos: string; senses: string[] };
/** 中文词语的一个英文译法：词性、英文、音标、标音（用读音相近的汉字记发音） */
export type TermEntry = { pos: string; word: string; ipa: string; sound: string };
export type AiParsed = {
  groups: SenseGroup[];
  notes: string[];
  /** 中文词语的英文译法 */
  entries: TermEntry[];
  /** 英文单词的标音（apple → 艾破） */
  sound: string;
  /** 中文词语的拼音 */
  pinyin: string;
};

/** 归一后的词性 → 中文名和其他写法 */
const POS: Record<string, [label: string, ...aliases: string[]]> = {
  n: ["名词", "noun"],
  v: ["动词", "verb", "vt", "vi"],
  adj: ["形容词", "adjective"],
  adv: ["副词", "adverb"],
  prep: ["介词"],
  conj: ["连词"],
  pron: ["代词"],
  num: ["数词"],
  int: ["感叹词"],
  aux: ["助动词"],
  phr: ["短语", "phrase"],
};
const POS_ALIASES = new Map(Object.entries(POS).flatMap(([key, names]) => [key, ...names].map((name) => [name, key] as const)));

/** 词性展示：n.(名词) → 「n 名词」；未知词性去掉括号里的中文后原样显示 */
export function posLabel(label: string): string {
  const key = posKey(label);
  return POS[key] ? `${key} ${POS[key][0]}` : label.trim();
}

/** 把 n.(名词)/noun/N. 之类归一成 n；未知词性保留首段小写字母 */
export function posKey(label: string): string {
  const t = label.trim().toLowerCase();
  const raw = t.match(/^[a-z]+/)?.[0] ?? t;
  return POS_ALIASES.get(raw) ?? raw;
}

/** 「总结；摘要；概要」→ 三条义项 */
export const splitSenses = (text: string) => text.split(/[；;]/).map((s) => s.trim()).filter(Boolean);

/** 同一词性（归一后）并成一组，按第一次出现的顺序 */
export function addSenses(groups: SenseGroup[], pos: string, senses: string[]) {
  if (!senses.length) return;
  const same = groups.find((g) => posKey(g.pos) === posKey(pos));
  if (same) same.senses.push(...senses);
  else groups.push({ pos, senses });
}

/** 比较释义是否重复：忽略空白、标点与大小写 */
const senseKey = (text: string) => text.toLowerCase().replace(/[\s，。；、,.;:：!！?？()（）[\]【】"'“”‘’·-]/g, "");

/** 已有义项 a 是否已经说了 b：归一后相等、完整包含（至少 2 个字），或核心字一半以上重合（「深入地」与「深深地」） */
function covers(a: string, b: string): boolean {
  const [ka, kb] = [senseKey(a), senseKey(b)];
  if (!ka || !kb) return false;
  if (ka === kb || (kb.length >= 2 && ka.includes(kb))) return true;
  const [ca, cb] = [ka, kb].map((k) => new Set(k.replace(/[的地得着了过]/g, "")));
  if (!ca.size || !cb.size) return false;
  return [...ca].filter((c) => cb.has(c)).length / Math.min(ca.size, cb.size) >= 0.5;
}

/**
 * 解析 AI 输出：
 * - 结构化「n|上下文」→ 词性 n、一条释义；同一词性的多行并成一组
 * - 兼容旧格式「n. 上下文；语境」→ 词性 n、按「；」拆成两条
 * - 「ctx|…」（以及旧提示词的「本句|…」）是本句中的意思：放进 notes，显示为「本句：…」
 * - 「sound|艾破」英文单词的标音、「py|huò bì」中文词语的拼音
 * - 「n|currency|ˈkɜːrənsi|克伦西」中文词语的英文译法 → entries
 * - 其他行放进 notes，不当作义项
 */
export function parseAiSenses(text: string): AiParsed {
  const groups: SenseGroup[] = [];
  const notes: string[] = [];
  const entries: TermEntry[] = [];
  let sound = "";
  let pinyin = "";
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^[-*•]\s*/, "");
    if (!line) continue;
    const ctx = line.match(/^(?:ctx|本句)\s*[|｜:：]\s*(.+)$/i);
    if (ctx) {
      notes.push(`本句：${ctx[1].trim()}`);
      continue;
    }
    // 标音 / 拼音：先于词性规则匹配（sound、py 也是 1–6 个字母）
    const tag = line.match(/^(sound|py)\s*[|｜]\s*(.+)$/i);
    if (tag) {
      if (tag[1].toLowerCase() === "py") pinyin = tag[2].trim();
      else sound = tag[2].trim();
      continue;
    }
    // 模型偶尔把标音行写成「单词|瑞斯旁斯」：义项开始之前、标签不是词性、后面是汉字，就当标音
    const looseSound = !sound && !groups.length && !entries.length ? line.match(/^([A-Za-z][A-Za-z' -]*?)\s*[|｜]\s*([^|｜]+)$/) : null;
    if (looseSound && !POS_ALIASES.has(looseSound[1].toLowerCase()) && /^[㐀-鿿\s·]+$/.test(looseSound[2].trim())) {
      sound = looseSound[2].trim();
      continue;
    }
    const pipe = line.match(/^([A-Za-z]{1,6})\s*[|｜]\s*(.+)$/);
    // 中文词语的英文译法：pos|英文|音标|标音（释义行只有一个「|」，不会走到这）
    const fields = pipe ? pipe[2].split(/[|｜]/).map((s) => s.trim()) : [];
    if (pipe && fields.length >= 3 && fields[0]) {
      entries.push({ pos: pipe[1], word: fields[0], ipa: fields[1].replace(/^\/|\/$/g, ""), sound: fields[2] });
      continue;
    }
    const dotted = pipe ? null : line.match(/^([A-Za-z]{1,6})\.\s*(.+)$/);
    const m = pipe ?? dotted;
    if (!m) {
      notes.push(line);
      continue;
    }
    // 模型偶尔在一行里用「；」并列多个义项，拆开后保证计数与展示一致
    addSenses(groups, m[1], splitSenses(m[2]));
  }
  return { groups, notes, entries, sound, pinyin };
}

/**
 * 合并词典义项与 AI 义项：
 * - 同一词性（归一后）合并，按顺序追加
 * - 全局去重（忽略标点/大小写）
 * - 词典里没有的词性不追加（onlyExistingPos），避免词性标错
 * - 每个词性最多 maxPerGroup 条，其中 AI 追加最多 maxExtraPerGroup 条
 */
export function mergeSenses(
  base: SenseGroup[],
  extra: SenseGroup[],
  opts: { onlyExistingPos?: boolean; maxPerGroup?: number; maxExtraPerGroup?: number } = {}
): SenseGroup[] {
  const { onlyExistingPos = base.length > 0, maxPerGroup = 8, maxExtraPerGroup = Infinity } = opts;
  const all = new Set<string>();
  // original 是词典原始义项：AI 的义项只和它比较近义，彼此不压制（否则「义项1/义项2」会被误删）
  const out = base.map((g) => {
    // 词典自身也可能重复同一义项，先按组去重
    const seen = new Set([""]);
    const senses = g.senses.filter((s) => !seen.has(senseKey(s)) && seen.add(senseKey(s)));
    return { pos: g.pos, senses, original: [...senses] };
  });
  for (const g of out) for (const s of g.senses) all.add(senseKey(s));

  for (const e of extra) {
    let group = out.find((g) => posKey(g.pos) === posKey(e.pos));
    if (!group) {
      if (onlyExistingPos) continue;
      group = { pos: e.pos, senses: [], original: [] };
      out.push(group);
    }
    const room = Math.min(maxPerGroup, group.senses.length + maxExtraPerGroup);
    for (const s of e.senses) {
      const key = senseKey(s);
      if (!key || all.has(key) || group.senses.length >= room || group.original.some((x) => covers(x, s))) continue;
      group.senses.push(s);
      all.add(key);
    }
  }
  return out.filter((g) => g.senses.length).map(({ pos, senses }) => ({ pos, senses }));
}
