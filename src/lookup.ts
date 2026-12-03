// 查询编排：普通源只选一个（随机），加 AI 流式输出；每个源一个 slot（loading/ok/error）。
// 单词的音标、例句、词典义项总是单独向有道词典要，与选中的普通源无关。
// AI 源流式输出：第一行是单词原形时拆出来（lemma），显示内容去掉这一行（旧版 LemmaParser）。
// 主窗口和划词弹框各自 createLookup() 一个实例。
import { signal } from "nsh";
import {
  activeProviders,
  dictionaryExtras,
  mergeExtras,
  type DictInfo,
  type ProviderId,
  type ProviderResult,
} from "./providers";
import type { CaptureContext } from "./context";
import { isSingleWord, splitLemma } from "./lemma";
import { maskLinks } from "./links";
import type { SenseGroup } from "./senses";
import { log, stackHere, textInfo } from "./log";

/** 查询实例编号：日志里区分弹框和主窗口、新旧弹框 */
let lookupCounter = 0;

/** 流式输出刷新界面的最短间隔（毫秒） */
const STREAM_FLUSH_MS = 120;

export interface Slot {
  id: ProviderId;
  status: "loading" | "ok" | "error";
  value?: ProviderResult;
  error?: string;
  /** 流式源（AI）：已到达、要显示的增量文本 */
  partial?: string;
  /** 流式源（AI）：推理模型在思考，正文还没开始 */
  thinking?: boolean;
  /** 流式源（AI）：服务已响应，在等模型开始输出（网关排队时可能很久） */
  connected?: boolean;
  /** 这次查询开始的时间：界面显示已等了几秒 */
  startedAt?: number;
}

export interface Lookup {
  slots: () => Slot[];
  /** 普通源（这次随机选中的那个）：弹框只显示它和 AI */
  primary: () => Slot | null;
  /** 有道词典的音标、例句、义项、原形：和选中哪个普通源无关，查单词时总会有 */
  dictionary: () => DictInfo | null;
  /** 单词原形：模型第一行给出的，否则词典给出的（只在查单个英文单词时） */
  lemma: () => string | null;
  /** 开始查询；返回的 Promise 在 AI 源结束（成功、失败或未配置）时完成 */
  run: (text: string, context?: CaptureContext | null) => Promise<void>;
  /** 取消进行中的查询（弹框关闭） */
  cancel: () => void;
}

export function createLookup(options?: { primaryOnly?: boolean }): Lookup {
  const slots = signal<Slot[]>([]);
  const lemma = signal<string | null>(null);
  const dictionary = signal<DictInfo | null>(null);
  /** 本次查询的普通源（随机选中的那个）：弹框只显示它 */
  const primaryId = signal<ProviderId | null>(null);
  let generation = 0;
  /** 进行中的 AI 请求：新查询或取消时中止，迟到的增量不再写回已关闭的窗口 */
  let inFlight: AbortController | null = null;
  /** 日志里的查询编号：弹框 p3、主窗口 m2 */
  const lk = `${options?.primaryOnly ? "p" : "m"}${++lookupCounter}`;

  const patch = (gen: number, id: ProviderId, fn: (s: Slot) => Slot) => {
    if (gen !== generation) {
      // 新的查询已开始或已取消：旧结果作废（只记结束状态，流式增量不刷日志）
      const next = fn({ id, status: "loading" });
      if (next.status !== "loading") log("lookup", "stale-result", { lk, gen, current: generation, provider: id, status: next.status });
      return;
    }
    slots.update((rs) => rs.map((r) => (r.id === id ? fn(r) : r)));
  };

  function run(text: string, context?: CaptureContext | null): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return Promise.resolve();
    if (inFlight) log("lookup", "abort-previous", { lk, gen: generation });
    inFlight?.abort();
    const controller = new AbortController();
    inFlight = controller;
    const gen = ++generation;
    const wantLemma = isSingleWord(trimmed);
    lemma.set(null);
    dictionary.set(null);
    const providers = activeProviders(trimmed);
    primaryId.set(providers.find((p) => p.id !== "ai")?.id ?? null);
    const started = Date.now();
    slots.set(providers.map((p) => ({ id: p.id, status: "loading" as const, startedAt: started })));
    let aiDone: Promise<void> = Promise.resolve();
    // 句子里的网址 / 路径换成 {0}{1}… 再送翻译，结果回来换回原文：翻译源不会改动它们
    const { masked, restore, links } = maskLinks(trimmed);
    log("lookup", "run", { lk, gen, text: textInfo(trimmed), providers: providers.map((p) => p.id).join(","), links: links.length || undefined });
    const restoreLines = (v: ProviderResult): ProviderResult => ({
      ...v,
      lines: v.lines.map((l) => ({ ...l, text: restore(l.text) })),
    });

    // 单词的词典信息（音标、双语例句、按词性的义项、原形）：与普通源、AI 并行；
    // 晚到时补进已显示的结果（选中的普通源如果是百度，词典信息同样要显示）
    const dict = wantLemma ? dictionaryExtras(trimmed) : Promise.resolve(null);
    dict
      .then((info) => {
        if (gen !== generation) return;
        dictionary.set(info);
        if (info?.lemma) lemma.set(info.lemma);
        log("lookup", "dict", {
          lk,
          gen,
          ms: Date.now() - started,
          phonetic: !!info?.phonetic,
          phoneticOf: info?.phoneticOf ? "lemma" : undefined,
          examples: info?.examples?.length ?? 0,
          senseGroups: info?.senses?.length ?? 0,
          lemma: info?.lemma ? "lemma" : undefined,
        });
        // 已经到达的普通源结果：把词典信息并进去（弹框从 slots 里取）
        slots.update((rs) =>
          rs.map((r) => (r.status === "ok" && r.id !== "ai" ? { ...r, value: r.value ? mergeExtras(r.value, info) : r.value } : r))
        );
      })
      .catch(() => {});

    for (const p of providers) {
      const done = (value: ProviderResult) => {
        if (gen === generation)
          log("lookup", "ok", {
            lk,
            gen,
            provider: p.id,
            ms: Date.now() - started,
            lines: value.lines.length,
            chars: value.lines.reduce((n, l) => n + l.text.length, 0),
            primary: p.id !== "ai" || undefined,
          });
        patch(gen, p.id, (r) => ({ ...r, status: "ok", value: restoreLines(value) }));
      };
      const fail = (e: unknown) => {
        const error = String((e as Error)?.message ?? e);
        if (gen === generation) log("lookup", "fail", { lk, gen, provider: p.id, ms: Date.now() - started, error });
        patch(gen, p.id, (r) => ({ ...r, status: "error", error }));
      };

      if (p.stream) {
        let raw = "";
        let thinking = false;
        // 流式增量节流：最多每 STREAM_FLUSH_MS 刷新一次界面（模型一秒能推几十个小块，
        // 每块都整段重渲染会让长译文反复重建大量文字节点，内存持续上涨）
        let flushTimer: ReturnType<typeof setTimeout> | null = null;
        const flush = () => {
          flushTimer = null;
          const body = restore(shown(false));
          patch(gen, p.id, (r) => ({ ...r, partial: body }));
        };
        const stopFlush = () => {
          if (flushTimer) clearTimeout(flushTimer);
          flushTimer = null;
        };
        const shown = (completed: boolean): string => {
          if (!wantLemma) return raw;
          const split = splitLemma(raw, completed);
          if (!split) return ""; // 第一行还没完整：先不显示
          if (split.lemma && gen === generation) lemma.set(split.lemma); // 模型给的原形优先于词典的
          return split.body.replace(/^\s+/, "");
        };
        aiDone = p
          .stream(
            masked,
            (delta) => {
              raw += delta;
              if (!flushTimer) flushTimer = setTimeout(flush, STREAM_FLUSH_MS);
            },
            context,
            controller.signal,
            {
              onConnected: () => patch(gen, p.id, (r) => ({ ...r, connected: true })),
              onThinking: () => {
                if (thinking) return;
                thinking = true;
                log("lookup", "thinking", { lk, gen, provider: p.id, ms: Date.now() - started });
                patch(gen, p.id, (r) => ({ ...r, thinking: true }));
              },
            }
          )
          .then(() => {
            stopFlush();
            const body = shown(true).trim();
            if (!body) throw new Error("no-entry");
            done({ lines: [{ text: body }] });
          })
          .catch((e) => {
            stopFlush();
            fail(e);
          });
      } else {
        // 普通源只有一个（随机选中的那个）：翻译一到就显示；词典信息晚到时再补进同一个结果
        let value: ProviderResult | null = null;
        p.run(masked)
          .then((v) => {
            value = v;
            const info = dictionary();
            done(info ? mergeExtras(v, info) : v);
          })
          .catch(fail);
      }
    }
    return aiDone;
  }

  return {
    slots: () => slots(),
    primary: () => {
      if (!options?.primaryOnly) return null;
      const id = primaryId();
      return id ? (slots().find((s) => s.id === id) ?? null) : null;
    },
    dictionary: () => dictionary(),
    lemma: () => lemma(),
    run,
    cancel: () => {
      // 带调用栈：弹框还开着却被取消（一直「查询中」）时，看是谁取消的
      log("lookup", "cancel", { lk, gen: generation, inFlight: !!inFlight, stack: stackHere() });
      generation++;
      inFlight?.abort();
      inFlight = null;
    },
  };
}

/**
 * 收藏时用的释义：优先模型的完整回复，其次有道词典按词性的义项（比一行机翻完整），
 * 再次机翻（旧版 DefinitionViewModel 的回退顺序）。
 */
export function bestExplain(slots: Slot[], dict?: DictInfo | null): string {
  const order: ProviderId[] = ["ai", "youdao", "baidu"];
  for (const id of order) {
    const s = slots.find((x) => x.id === id);
    if (s?.status === "ok" && s.value?.lines.length) {
      return s.value.lines
        .slice(0, 8)
        .map((l) => (l.pos ? `${l.pos} ${l.text}` : l.text))
        .join("\n");
    }
  }
  const senses = dictSenses(dict ?? null);
  if (senses.length)
    return senses.map((g) => (g.pos ? `${g.pos} ${g.senses.join("；")}` : g.senses.join("；"))).join("\n");
  return "";
}

/** 例句：有道词典的双语例句（与这次随机选中哪个普通源无关） */
export function dictExamples(dict: DictInfo | null): { en: string; zh: string }[] {
  return dict?.examples ?? [];
}

/** 词典按词性给出的义项（有道词典） */
export function dictSenses(dict: DictInfo | null): SenseGroup[] {
  return dict?.senses ?? [];
}

/** 音标（有道词典） */
export function dictPhonetic(dict: DictInfo | null): string {
  return dict?.phonetic ?? "";
}

/** 音标属于哪个词：变形词借用原形的音标时是原形，否则空串 */
export function dictPhoneticOf(dict: DictInfo | null): string {
  return dict?.phonetic ? dict.phoneticOf ?? "" : "";
}
