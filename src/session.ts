// 一次查词会话（弹框与主窗口共用）：查询 + 原形 + 查询次数 + 收藏 / 复制。
import { computed, signal } from "nsh";
import { speak } from "./audio";
import { bestExplain, createLookup, dictPhonetic } from "./lookup";
import type { CaptureContext } from "./context";
import { normalizeWord, termTypeOf, FREQUENT_LOOKUP_COUNT } from "./lemma";
import { addStar, isStarred, recordLookup, removeStars } from "./store/library";

export type LookupSession = ReturnType<typeof createLookupSession>;

export function createLookupSession(options?: { primaryOnly?: boolean }) {
  const lookup = createLookup(options);
  /** 查询的原文 */
  const query = signal("");
  const context = signal<CaptureContext | null>(null);
  /** 记录后的累计查询次数；0 表示还在等 AI 给出原形 */
  const count = signal(0);
  /** 正在等 AI 输出完以便收藏 */
  const starring = signal(false);
  let aiSettled: Promise<void> = Promise.resolve();

  /** 收藏与记录用的词：AI 给出的原形，否则原文（单词句首大写转小写） */
  const word = computed(() => lookup.lemma() ?? (termTypeOf(query()) === "word" ? normalizeWord(query()) : query()));
  const starred = () => isStarred(word());

  function run(text: string, ctx?: CaptureContext | null) {
    const t = text.trim();
    if (!t) return;
    query.set(t);
    context.set(ctx ?? null);
    count.set(0);
    aiSettled = lookup.run(t, ctx);
    // AI 结束后才知道原形：按原形记录查词（AI 未配置或失败时按原文）
    void aiSettled.then(() => {
      if (query() === t) count.set(recordLookup(word(), ctx ?? undefined));
    });
  }

  async function toggleStar() {
    if (starred()) return void removeStars([word()]);
    // AI 仍在输出时等它输出完再保存完整释义
    starring.set(true);
    await aiSettled.finally(() => starring.set(false));
    addStar({
      word: word(),
      explain: bestExplain(lookup.slots(), lookup.dictionary()),
      context: context()?.context,
      title: context()?.title,
    });
  }

  const phonetic = () => dictPhonetic(lookup.dictionary());
  /** 音标属于原形时是原形（查 environments 显示 environment 的音标），否则空串 */
  const phoneticOf = () => lookup.dictionary()?.phoneticOf ?? "";

  return {
    lookup,
    query: () => query(),
    /** 原形与原文不同时显示「原形 xxx」 */
    lemmaLabel: () => (lookup.lemma() !== query() ? lookup.lemma() : null),
    count: () => count(),
    starred,
    /** 查过多次还没收藏：标题栏提示「已查 N 次，收藏？」 */
    suggestStar: () => count() >= FREQUENT_LOOKUP_COUNT && !starred(),
    starring: () => starring(),
    run,
    cancel: lookup.cancel,
    phonetic,
    phoneticOf,
    pronounce: () => speak(query()),
    toggleStar,
    /** 原文、音标和释义，复制用；弹框只取这次随机选中的普通源 */
    copyText: () => {
      const of = phoneticOf();
      const primary = lookup.primary();
      const sources = !options?.primaryOnly ? lookup.slots() : primary ? [primary] : [];
      const title = `${query()}${phonetic() ? ` [${of ? `${of} ` : ""}${phonetic()}]` : ""}`;
      return [title, bestExplain(sources, lookup.dictionary())].filter(Boolean).join("\n\n");
    },
  };
}
