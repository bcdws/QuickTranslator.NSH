// 查询编排：并发跑所有启用的翻译源，每个源一个 slot（loading/ok/error）。
// 主窗口和划词弹窗各自 createLookup() 一个实例；signal 在同一引擎内全局响应。
import { signal } from "nsh";
import { providers, type ProviderId, type ProviderResult } from "./providers";

export interface Slot {
  id: ProviderId;
  status: "loading" | "ok" | "error";
  value?: ProviderResult;
  error?: string;
}

export interface Lookup {
  slots: () => Slot[];
  run: (text: string) => void;
}

export function createLookup(initialText?: string): Lookup {
  const [slots, setSlots] = signal<Slot[]>([]);

  function run(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setSlots(providers.map((p) => ({ id: p.id, status: "loading" as const })));
    for (const p of providers) {
      p.run(trimmed)
        .then((value) =>
          setSlots((rs) => rs.map((r) => (r.id === p.id ? { ...r, status: "ok", value } : r)))
        )
        .catch((e: any) =>
          setSlots((rs) =>
            rs.map((r) => (r.id === p.id ? { ...r, status: "error", error: String(e?.message ?? e) } : r))
          )
        );
    }
  }

  if (initialText) run(initialText);
  return { slots, run };
}
