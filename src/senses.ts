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

const POS_ALIASES: Record<string, string> = {
  n: "n",
  noun: "n",
  "名词": "n",
  v: "v",
  verb: "v",
  vt: "v",
  vi: "v",
  "动词": "v",
  adj: "adj",
  adjective: "adj",
  "形容词": "adj",
  adv: "adv",
  adverb: "adv",
  "副词": "adv",
  prep: "prep",
  "介词": "prep",
  conj: "conj",
  "连词": "conj",
  pron: "pron",
  "代词": "pron",
  num: "num",
  "数词": "num",
  int: "int",
  "感叹词": "int",
  aux: "aux",
  "助动词": "aux",
  phr: "phr",
  phrase: "phr",
  "短语": "phr",
};

const POS_LABELS: Record<string, string> = {
  n: "名词",
  v: "动词",
  adj: "形容词",
  adv: "副词",
  prep: "介词",
  conj: "连词",
  pron: "代词",
  num: "数词",
  int: "感叹词",
  aux: "助动词",
  phr: "短语",
};

/** 词性展示：n.(名词) → 「n 名词」；未知词性去掉括号里的中文后原样显示 */
export function posLabel(label: string): string {
  const key = posKey(label);
  const cn = POS_LABELS[key];
  return cn ? `${key} ${cn}` : label.trim();
}

/** 把 n.(名词)/noun/N. 之类归一成 n；未知词性保留首段小写字母 */
export function posKey(label: string): string {
  const t = label.trim().toLowerCase();
  const letters = t.match(/^([a-z]+)/);
  const raw = letters?.[1] ?? t;
  return POS_ALIASES[raw] ?? raw;
}

/** 比较释义是否重复：忽略空白、标点与大小写 */
function senseKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s，。；、,.;:：!！?？()（）[\]【】"'“”‘’·-]/g, "");
}

/** 语义重复：归一后相等，或已有义项完整包含 AI 的这条（至少 2 个字） */
function containsSense(a: string, b: string): boolean {
  const ka = senseKey(a);
  const kb = senseKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  if (ka.length < 2 || kb.length < 2) return false;
  return ka.includes(kb);
}

/** 去掉副词/形容词/助词尾，便于比较「深入地」「深深地」这类近义写法 */
function coreSense(text: string): string {
  return senseKey(text).replace(/[的地得着了过]/g, "");
}

/** 近义重复：核心字有一半以上重合（如「深入地」与「深深地」、「深海」与「海，海渊，大洋」） */
function similarSense(a: string, b: string): boolean {
  const ca = coreSense(a);
  const cb = coreSense(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const setA = new Set(ca.split(""));
  const setB = new Set(cb.split(""));
  let hit = 0;
  for (const ch of setA) if (setB.has(ch)) hit += 1;
  return hit / Math.min(setA.size, setB.size) >= 0.5;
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
    if (looseSound && !(looseSound[1].toLowerCase() in POS_ALIASES) && /^[㐀-鿿\s·]+$/.test(looseSound[2].trim())) {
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
    // 模型偶尔在一行里用「；」并列多个义项，按同样规则拆开，保证计数与展示一致
    const senses = m[2]
      .split(/[；;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!senses.length) continue;
    // 同一词性（归一后）并成一组，弹框里一行显示（n. 货币；通货；流通），按第一次出现的顺序
    const same = groups.find((g) => posKey(g.pos) === posKey(m[1]));
    if (same) same.senses.push(...senses);
    else groups.push({ pos: m[1], senses });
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
  const onlyExisting = opts.onlyExistingPos ?? base.length > 0;
  const cap = opts.maxPerGroup ?? 8;
  const extraCap = opts.maxExtraPerGroup ?? Infinity;
  const out = base.map((g) => ({ pos: g.pos, senses: [...g.senses] }));
  // 词典自身也可能重复同一义项，先按组去重
  for (const g of out) {
    const seen = new Set<string>();
    g.senses = g.senses.filter((s) => {
      const key = senseKey(s);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  // 只与词典原始义项比较近义/包含；AI 之间不互相压制（否则「义项1/义项2」会被误删）
  const baseOnly = out.map((g) => [...g.senses]);
  const seen = out.map((g) => new Set(g.senses.map(senseKey)));
  const all = new Set(seen.flatMap((s) => [...s]));

  for (const e of extra) {
    let index = out.findIndex((g) => posKey(g.pos) === posKey(e.pos));
    if (index < 0) {
      if (onlyExisting) continue;
      out.push({ pos: e.pos, senses: [] });
      seen.push(new Set());
      baseOnly.push([]);
      index = out.length - 1;
    }
    const group = out[index];
    const base = baseOnly[index];
    const start = group.senses.length;
    for (const s of e.senses) {
      const key = senseKey(s);
      if (!key || all.has(key) || group.senses.length >= cap) continue;
      // 语义重复：已有义项包含它，或核心字高度重合（如「深入地」与「深深地」）
      if (base.some((x) => containsSense(x, s) || similarSense(x, s))) continue;
      if (group.senses.length - start >= extraCap) break;
      group.senses.push(s);
      seen[index].add(key);
      all.add(key);
    }
  }
  return out.filter((g) => g.senses.length);
}
