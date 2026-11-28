// 查询编排：并发跑所有启用的翻译源，每个源一个 slot（loading/ok/error）。
// 主窗口和划词弹窗各自 createLookup() 一个实例；signal 在同一引擎内全局响应。
// 上下文（取词来源/所在句子）随查询传递给 AI 源填充提示词占位符（旧版：查词弹框带 context）。
// API 依据 .nsh/types/nsh/index.d.ts:641：signal(value) 返回 Signal<T>（.set/.update）。
import { signal } from "nsh";
import { providers, type ProviderId, type ProviderResult } from "./providers";
import type { CaptureContext } from "./context";

export interface Slot {
  id: ProviderId;
  status: "loading" | "ok" | "error";
  value?: ProviderResult;
  error?: string;
  /** 流式源（AI）：已到达的增量文本（value 在流结束后才有完整结果） */
  partial?: string;
}

export interface Lookup {
  slots: () => Slot[];
  run: (text: string, context?: CaptureContext | null) => void;
}

export function createLookup(initialText?: string): Lookup {
  const slots = signal<Slot[]>([]);

  function run(text: string, context?: CaptureContext | null) {
    const trimmed = text.trim();
    if (!trimmed) return;
    slots.set(providers.map((p) => ({ id: p.id, status: "loading" as const })));
    for (const p of providers) {
      const done = (value: ProviderResult) =>
        slots.update((rs) => rs.map((r) => (r.id === p.id ? { ...r, status: "ok" as const, value } : r)));
      const fail = (e: unknown) =>
        slots.update((rs) =>
          rs.map((r) =>
            r.id === p.id ? { ...r, status: "error" as const, error: String((e as Error)?.message ?? e) } : r
          )
        );
      if (p.stream) {
        // 流式源：增量先落到 partial（弹窗实时出字），流结束再落完整 value
        p.stream(trimmed, (delta) =>
          slots.update((rs) =>
            rs.map((r) => (r.id === p.id ? { ...r, partial: (r.partial ?? "") + delta } : r))
          )
        , context)
          .then(done)
          .catch(fail);
      } else {
        p.run(trimmed).then(done).catch(fail);
      }
    }
  }

  if (initialText) run(initialText);
  return { slots: () => slots(), run };
}
