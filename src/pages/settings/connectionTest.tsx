// 「测试连接」：AI 接口与收藏同步共用。改了连接信息或离开分区时中止，迟到的结果不显示。
import { signal, Text } from "nsh";

export function createConnectionTest(run: (signal: AbortSignal) => Promise<string>, describe: (e: unknown) => string) {
  const request = signal<AbortController | null>(null);
  const result = signal<{ ok: boolean; text: string } | null>(null);
  const stop = () => {
    request()?.abort();
    request.set(null);
  };
  return {
    testing: () => !!request(),
    result,
    stop,
    /** 中止并清掉上次的结果 */
    clear: () => {
      stop();
      result.set(null);
    },
    async test() {
      const controller = new AbortController();
      const show = (ok: boolean, text: string) => {
        if (!controller.signal.aborted) result.set({ ok, text });
      };
      request.set(controller);
      result.set(null);
      try {
        show(true, await run(controller.signal));
      } catch (e) {
        show(false, describe(e));
      } finally {
        if (request() === controller) request.set(null);
      }
    },
  };
}

export const TestResult = (props: { result: { ok: boolean; text: string } | null; testID: string }) => (
  <If when={props.result}>
    {(r) => <Text testID={props.testID} class={`text-xs ${r().ok ? "text-success" : "text-destructive"}`}>{r().text}</Text>}
  </If>
);
