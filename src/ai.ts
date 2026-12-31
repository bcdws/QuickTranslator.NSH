// OpenAI 兼容 chat/completions 流式调用（旧版 Services/ChatGptService.cs）：
// - max_tokens 来自设置（推理模型的思考也算在内，默认 2000）；
// - 设置中的「额外参数」（JSON 对象）合并到请求体顶层，同名字段以额外参数为准；
// - 带 stream_options.include_usage 获取用量；服务不认识这个参数时去掉重试一次并记住该地址，用量改为按字数估算；
// - 业务调用记入用量统计（store/usage），独立的连接测试除外。
import { settings, type AiSettings } from "./settings";
import { estimateTokens, recordUsage, type AiPurpose } from "./store/usage";
import { log, type LogData } from "./log";
import { debounce, errorText } from "./util";

/** 请求编号：日志里把同一次请求的几条记录串起来 */
let requestCounter = 0;

export interface ChatOptions {
  system: string;
  user: string;
  purpose: AiPurpose;
  temperature: number;
  onDelta?: (delta: string) => void;
  /** 推理模型在输出思考内容（reasoning_content），正文还没开始 */
  onThinking?: () => void;
  /** 服务已响应（收到响应头），在等模型开始输出：网关排队时这段可能很长 */
  onConnected?: () => void;
  signal?: AbortSignal;
  /** 空闲超时，默认 AI_IDLE_TIMEOUT_MS */
  idleTimeoutMs?: number;
  /** 随 user 消息附带的图片（data: URL，OpenAI 兼容的 image_url 格式）；模型要支持识图 */
  image?: string;
}

/** 这么久没收到任何数据（连接、思考、正文都算）就放弃：本地网关卡住时不会一直「查询中」 */
export const AI_IDLE_TIMEOUT_MS = 30_000;

/** 明确拒绝 stream_options 的接口地址 */
let usageOptionRejected = "";

export const aiConfigured = () => !!settings().ai.endpoint.trim();

/** 解析「额外参数」：空串为 {}；不是 JSON 对象时返回 null（设置页据此提示） */
export function parseExtraParams(text: string): Record<string, unknown> | null {
  if (!text.trim()) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type Connection = Pick<AiSettings, "endpoint" | "apiKey" | "model">;

export const chat = (opts: ChatOptions): Promise<string> => requestChat(opts, settings().ai);

/** 测试只使用草稿中的连接参数。固定短消息，避免带出用户提示词、查询历史或自定义 messages。 */
export async function testAiConnection(connection: Connection, signal: AbortSignal): Promise<void> {
  const response = await requestChat(
    { system: "Reply with OK.", user: "Test", purpose: "test", temperature: 0.3, signal, idleTimeoutMs: 15_000 },
    { ...connection, maxTokens: 64, extraParams: "" }
  );
  if (!response.trim()) throw new Error("empty-response");
}

/** 一行 SSE 里的内容；心跳、[DONE]、不完整的行返回 null */
function parseChunk(line: string) {
  const payload = /^\s*data:(.*)$/s.exec(line)?.[1].trim();
  if (!payload || payload === "[DONE]") return null;
  try {
    const chunk = JSON.parse(payload);
    const choice = chunk.choices?.[0]; // 可能为空数组（最后的 usage 块）
    const delta = choice?.delta;
    return {
      error: chunk.error ? String(chunk.error.message ?? chunk.error) : undefined,
      usage: (choice?.usage ?? chunk.usage) as { prompt_tokens?: number; completion_tokens?: number } | undefined,
      content: typeof delta?.content === "string" ? (delta.content as string) : "",
      thinking: !!(delta?.reasoning_content || delta?.reasoning),
    };
  } catch {
    return null;
  }
}

async function httpError(res: Response): Promise<string> {
  const detail = await res.text().catch(() => "");
  return `HTTP ${res.status}${detail ? `: ${detail}` : ""}`;
}

async function requestChat(
  opts: Omit<ChatOptions, "purpose"> & { purpose: AiPurpose | "test" },
  config: Connection & Pick<AiSettings, "maxTokens" | "extraParams">
): Promise<string> {
  const { endpoint, apiKey, model, maxTokens, extraParams } = config;
  if (!endpoint.trim()) throw new Error("ai-not-configured");
  const url = endpoint.trim().replace(/\/+$/, "") + "/chat/completions";
  const extra = parseExtraParams(extraParams) ?? {};
  const rid = ++requestCounter;
  const started = Date.now();
  const note = (event: string, data?: LogData) => log("ai", event, { rid, ms: Date.now() - started, ...data });
  note("start", {
    purpose: opts.purpose, host: URL.parse(url)?.host ?? "", model,
    user: opts.user.length, system: opts.system.length, image: opts.image?.length,
  });

  // 空闲超时：调用方的中止（弹框关闭）照常生效；另外每收到一块数据就重新计时，
  // 超过 idleTimeoutMs 一点数据都没有就中止，报 ai-timeout
  const ctrl = new AbortController();
  let timedOut = false;
  const idle = debounce(() => {
    timedOut = true;
    ctrl.abort();
  }, opts.idleTimeoutMs ?? AI_IDLE_TIMEOUT_MS);
  const callerAbort = () => {
    note("caller-abort");
    ctrl.abort();
  };
  if (opts.signal?.aborted) callerAbort();
  else opts.signal?.addEventListener("abort", callerAbort);

  const send = (withUsage: boolean) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: opts.system },
          {
            role: "user",
            content: opts.image
              ? [{ type: "text", text: opts.user }, { type: "image_url", image_url: { url: opts.image } }]
              : opts.user,
          },
        ],
        stream: true,
        temperature: opts.temperature,
        max_tokens: maxTokens,
        ...(withUsage ? { stream_options: { include_usage: true } } : {}),
        ...extra,
      }),
      signal: ctrl.signal,
    });

  try {
    idle();
    return await stream();
  } catch (e) {
    const error = timedOut ? new Error("ai-timeout") : e;
    note("fail", { error: opts.purpose === "test" ? "test-failed" : errorText(error), timedOut: timedOut || undefined });
    throw error;
  } finally {
    idle.cancel();
    opts.signal?.removeEventListener("abort", callerAbort);
  }

  async function stream(): Promise<string> {
    const withUsage = usageOptionRejected !== url && !("stream_options" in extra);
    let res = await send(withUsage);
    if (!res.ok) {
      const error = await httpError(res);
      if (!withUsage || !/stream_options/i.test(error)) throw new Error(error.slice(0, 210));
      usageOptionRejected = url;
      note("retry-without-usage");
      res = await send(false);
      if (!res.ok) throw new Error((await httpError(res)).slice(0, 210));
    }
    if (!res.body) throw new Error("no-body");
    note("headers", { status: res.status });
    opts.onConnected?.();

    const reader = res.body.getReader();
    // 中止（超时或弹框关闭）时直接取消读取：不指望 fetch 的 signal 一定能打断进行中的 read()
    const cancelRead = () => void reader.cancel().catch(() => {});
    if (ctrl.signal.aborted) cancelRead();
    else ctrl.signal.addEventListener("abort", cancelRead);
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    let sawThinking = false;
    let streamError: string | undefined;
    let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
    const handleLine = (line: string) => {
      const chunk = parseChunk(line);
      if (!chunk) return;
      if (chunk.error) return void (streamError = chunk.error);
      usage = chunk.usage ?? usage;
      if (chunk.content) {
        if (!full) note("first-content");
        full += chunk.content;
        opts.onDelta?.(chunk.content);
      } else if (!full && chunk.thinking) {
        if (!sawThinking) note("first-thinking");
        sawThinking = true;
        opts.onThinking?.();
      }
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        idle();
        const lines = (buffer + decoder.decode(value, { stream: true })).split("\n");
        buffer = lines.pop()!;
        lines.forEach(handleLine);
      }
      handleLine(buffer);
    } finally {
      ctrl.signal.removeEventListener("abort", cancelRead);
      // 连接测试不计入查词等业务用量；服务没返回用量时按字数估算
      if (opts.purpose !== "test") {
        const known = usage?.prompt_tokens != null || usage?.completion_tokens != null;
        const prompt = known ? usage?.prompt_tokens ?? 0 : estimateTokens(opts.system) + estimateTokens(opts.user) + 8;
        recordUsage(opts.purpose, prompt, known ? usage?.completion_tokens ?? 0 : estimateTokens(full), !known);
      }
    }
    // 读取被取消时 read() 正常结束：按中止处理，不能当成「回复完了」
    if (ctrl.signal.aborted) throw new Error("aborted");
    if (streamError) throw new Error(streamError);
    note("done", { chars: full.length, promptTokens: usage?.prompt_tokens, completionTokens: usage?.completion_tokens });
    return full;
  }
}
