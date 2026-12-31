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
  type Provider,
  type ProviderId,
  type ProviderResult,
} from "./providers";
import type { CaptureContext } from "./context";
import { isSingleWord, splitLemma } from "./lemma";
import { maskLinks } from "./links";
import { log, stackHere, textInfo, type LogData } from "./log";
import { errorText } from "./util";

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

export type Lookup = ReturnType<typeof createLookup>;

export function createLookup(options?: { primaryOnly?: boolean }) {
  const slots = signal<Slot[]>([]);
  /** 单词原形：模型第一行给出的，否则词典给出的（只在查单个英文单词时） */
  const lemma = signal<string | null>(null);
  /** 有道词典的音标、例句、义项、原形：和选中哪个普通源无关，查单词时总会有 */
  const dictionary = signal<DictInfo | null>(null);
  /** 每次查询、取消都加一：旧查询迟到的结果据此作废 */
  let generation = 0;
  /** 进行中的 AI 请求：新查询或取消时中止 */
  let inFlight: AbortController | null = null;
  /** 日志里的查询编号：弹框 p3、主窗口 m2 */
  const lk = `${options?.primaryOnly ? "p" : "m"}${++lookupCounter}`;

  /** 开始查询；返回的 Promise 在 AI 源结束（成功、失败或未配置）时完成 */
  async function run(text: string, context?: CaptureContext | null): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    inFlight?.abort();
    const controller = (inFlight = new AbortController());
    const gen = ++generation;
    const started = Date.now();
    const current = () => gen === generation;
    const note = (event: string, data?: LogData) => log("lookup", event, { lk, gen, ms: Date.now() - started, ...data });
    const patch = (id: ProviderId, change: Partial<Slot>) => {
      if (current()) slots.update((rs) => rs.map((r) => (r.id === id ? { ...r, ...change } : r)));
      else if (change.status) note("stale-result", { current: generation, provider: id, status: change.status });
    };

    const wantLemma = isSingleWord(trimmed);
    lemma.set(null);
    dictionary.set(null);
    const providers = activeProviders(trimmed);
    slots.set(providers.map((p) => ({ id: p.id, status: "loading", startedAt: started })));
    // 句子里的网址 / 路径换成 {0}{1}… 再送翻译，结果回来换回原文：翻译源不会改动它们
    const { masked, restore, links } = maskLinks(trimmed);
    note("run", { text: textInfo(trimmed), providers: providers.map((p) => p.id).join(","), links: links.length || undefined });

    const done = (id: ProviderId, value: ProviderResult) => {
      const lines = value.lines.map((l) => ({ ...l, text: restore(l.text) }));
      if (current()) note("ok", { provider: id, lines: lines.length, chars: lines.reduce((n, l) => n + l.text.length, 0) });
      patch(id, { status: "ok", value: { ...value, lines } });
    };
    const fail = (id: ProviderId, e: unknown) => {
      const error = errorText(e);
      if (current()) note("fail", { provider: id, error });
      patch(id, { status: "error", error });
    };

    // 词典信息与普通源、AI 并行；晚到时补进已显示的结果（选中的普通源是百度时也要显示）
    if (wantLemma)
      void dictionaryExtras(trimmed).then((info) => {
        if (!current()) return;
        dictionary.set(info);
        if (info.lemma) lemma.set(info.lemma);
        note("dict", {
          phonetic: !!info.phonetic, borrowed: !!info.phoneticOf, lemma: !!info.lemma,
          examples: info.examples?.length ?? 0, senseGroups: info.senses?.length ?? 0,
        });
        slots.update((rs) => rs.map((r) => (r.id !== "ai" && r.value ? { ...r, value: mergeExtras(r.value, info) } : r)));
      });

    async function runStream(p: Provider) {
      let raw = "";
      let thinking = false;
      /** 要显示的内容：单词查询去掉第一行的原形；第一行还没输出完整时先不显示 */
      const shown = (completed: boolean): string => {
        const split = wantLemma ? splitLemma(raw, completed) : { lemma: null, body: raw };
        if (split?.lemma && current()) lemma.set(split.lemma); // 模型给的原形优先于词典的
        return split?.body.trimStart() ?? "";
      };
      // 最多每 STREAM_FLUSH_MS 刷新一次界面：模型一秒能推几十个小块，
      // 每块都整段重渲染会让长译文反复重建大量文字节点，内存持续上涨
      let timer: ReturnType<typeof setTimeout> | undefined;
      const flush = () => {
        timer = undefined;
        patch(p.id, { partial: restore(shown(false)) });
      };
      try {
        await p.stream!(masked, (delta) => {
          raw += delta;
          timer ??= setTimeout(flush, STREAM_FLUSH_MS);
        }, context, controller.signal, {
          onConnected: () => patch(p.id, { connected: true }),
          onThinking: () => {
            if (thinking) return;
            thinking = true;
            note("thinking", { provider: p.id });
            patch(p.id, { thinking: true });
          },
        });
        const body = shown(true).trim();
        if (!body) throw new Error("no-entry");
        done(p.id, { lines: [{ text: body }] });
      } catch (e) {
        fail(p.id, e);
      } finally {
        clearTimeout(timer);
      }
    }

    for (const p of providers)
      if (!p.stream) void p.run(masked).then((v) => done(p.id, mergeExtras(v, current() ? dictionary() : null))).catch((e) => fail(p.id, e));
    await Promise.all(providers.filter((p) => p.stream).map(runStream));
  }

  return {
    slots: () => slots(),
    /** 普通源（这次随机选中的那个）：弹框只显示它和 AI */
    primary: () => (options?.primaryOnly && slots().find((s) => s.id !== "ai")) || null,
    dictionary: () => dictionary(),
    lemma: () => lemma(),
    run,
    /** 取消进行中的查询（弹框关闭） */
    cancel: () => {
      // 带调用栈：弹框还开着却被取消（一直「查询中」）时，看是谁取消的
      log("lookup", "cancel", { lk, gen: generation, inFlight: !!inFlight, stack: stackHere() });
      generation++;
      inFlight?.abort();
      inFlight = null;
    },
  };
}

/** 结果 → 文本：每行「词性 释义」 */
export const linesText = (value?: ProviderResult, limit = Infinity) =>
  (value?.lines ?? []).slice(0, limit).map((l) => (l.pos ? `${l.pos} ${l.text}` : l.text)).join("\n");

/** 收藏时用的释义：优先模型的完整回复，其次普通源的机翻，再次有道词典按词性的义项 */
export function bestExplain(slots: Slot[], dict: DictInfo | null): string {
  for (const id of ["ai", "youdao", "baidu"] as const) {
    const s = slots.find((x) => x.id === id);
    if (s?.status === "ok" && s.value?.lines.length) return linesText(s.value, 8);
  }
  return dictSenses(dict).map((g) => `${g.pos ? `${g.pos} ` : ""}${g.senses.join("；")}`).join("\n");
}

/** 词典按词性给出的义项 */
export const dictSenses = (dict: DictInfo | null) => dict?.senses ?? [];
/** 音标 */
export const dictPhonetic = (dict: DictInfo | null) => dict?.phonetic ?? "";
