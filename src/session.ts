// 一次查词会话（弹框与主窗口共用）：查询 + 原形 + 查询次数 + 收藏 / 复制。
// 旧版对应：DefinitionViewModel（第 N 次查询、已查 N 次收藏？、收藏时等 AI 输出完再保存）。
import { computed, signal } from "nsh";
import { speak } from "./audio";
import { bestExplain, bestPhonetic, createLookup } from "./lookup";
import type { CaptureContext } from "./context";
import { normalizeWord, termTypeOf, FREQUENT_LOOKUP_COUNT } from "./lemma";
import { addStar, isStarred, recordLookup, removeStars } from "./store/library";

export interface LookupSession {
  lookup: ReturnType<typeof createLookup>;
  /** 查询的原文 */
  query: () => string;
  /** 收藏与记录用的词：AI 给出的原形，否则原文（单词句首大写转小写） */
  word: () => string;
  /** 原形与原文不同时显示「原形 xxx」 */
  lemmaLabel: () => string | null;
  /** 记录后的累计查询次数；0 表示还在等 AI 给出原形 */
  count: () => number;
  starred: () => boolean;
  /** 查过多次还没收藏：标题栏提示「已查 N 次，收藏？」 */
  suggestStar: () => boolean;
  /** 正在等 AI 输出完以便收藏 */
  starring: () => boolean;
  run: (text: string, context?: CaptureContext | null) => void;
  /** 取消进行中的查询（弹框/主窗口关闭时），迟到的流式增量不再写回 */
  cancel: () => void;
  /** 音标（结果源给的，通常是 dict.cn） */
  phonetic: () => string | null;
  /** 播放发音：有道音源，失败时退回结果源给的音频地址 */
  pronounce: () => Promise<boolean>;
  toggleStar: () => Promise<void>;
  /** 原文、音标和释义，复制用 */
  copyText: () => string;
}

/**
 * 后台收藏一段文字（弹框中选中原文的一部分点「收藏」）：先查一遍拿到释义与原形，再连同上下文保存。
 * 旧版：直接收藏会在后台生成释义后保存，下方显示进度。
 */
export async function starInBackground(text: string, ctx: CaptureContext | null): Promise<string> {
  const lookup = createLookup();
  await lookup.run(text, ctx);
  const lemma = lookup.lemma();
  const word = lemma ?? (termTypeOf(text) === "word" ? normalizeWord(text) : text.trim());
  addStar({
    word,
    pronounce: bestPhonetic(lookup.slots()),
    explain: bestExplain(lookup.slots()),
    context: ctx?.context ?? "",
    app: ctx?.app ?? "",
    title: ctx?.title ?? "",
  });
  return word;
}

export function createLookupSession(options?: { primaryOnly?: boolean }): LookupSession {
  const lookup = createLookup(options);
  /** 弹框只用最快完成的普通源；主窗口（默认）用全部 */
  const sources = () => {
    if (!options?.primaryOnly) return lookup.slots();
    const p = lookup.primary();
    return p ? [p] : [];
  };
  const query = signal("");
  const context = signal<CaptureContext | null>(null);
  const count = signal(0);
  const starring = signal(false);
  let aiSettled: Promise<void> = Promise.resolve();

  const word = computed(() => {
    const q = query();
    const lemma = lookup.lemma();
    if (lemma) return lemma;
    return termTypeOf(q) === "word" ? normalizeWord(q) : q;
  });

  function run(text: string, ctx?: CaptureContext | null) {
    const t = text.trim();
    if (!t) return;
    query.set(t);
    context.set(ctx ?? null);
    count.set(0);
    const mine = lookup.run(t, ctx);
    aiSettled = mine;
    // AI 结束后才知道原形：按原形记录查词（旧版：收藏、记录用原形，AI 未配置或失败时按原文）
    void mine.then(() => {
      if (query() !== t) return;
      count.set(recordLookup(word(), { context: ctx?.context, app: ctx?.app, title: ctx?.title }));
    });
  }

  async function toggleStar() {
    if (isStarred(word())) {
      removeStars([word()]);
      return;
    }
    // AI 仍在输出时等它输出完再保存完整释义
    starring.set(true);
    try {
      await aiSettled;
    } finally {
      starring.set(false);
    }
    const ctx = context();
    addStar({
      word: word(),
      pronounce: bestPhonetic(lookup.slots()),
      explain: bestExplain(lookup.slots()),
      context: ctx?.context ?? "",
      app: ctx?.app ?? "",
      title: ctx?.title ?? "",
    });
  }

  return {
    lookup,
    query: () => query(),
    word: () => word(),
    lemmaLabel: () => {
      const l = lookup.lemma();
      return l && l !== query() ? l : null;
    },
    count: () => count(),
    phonetic: () => bestPhonetic(sources()),
    starred: () => isStarred(word()),
    suggestStar: () => count() >= FREQUENT_LOOKUP_COUNT && !isStarred(word()),
    starring: () => starring(),
    run,
    cancel: () => lookup.cancel(),
    pronounce: () => {
      const fallback = sources().find((s) => s.status === "ok" && s.value?.audioUrl)?.value?.audioUrl;
      return speak(query() || word(), fallback);
    },
    toggleStar,
    copyText: () => {
      const phonetic = bestPhonetic(sources());
      // 旧版：第一行「原文 [音标]」，空行后接释义
      return [`${query()}${phonetic ? ` [${phonetic}]` : ""}`, bestExplain(sources())].filter(Boolean).join("\n\n");
    },
  };
}
