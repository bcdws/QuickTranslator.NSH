// OpenAI 兼容 chat/completions 流式调用（旧版 Services/ChatGptService.cs）：
// - max_tokens 来自设置（推理模型的思考也算在内，默认 2000）；
// - 设置中的「额外参数」（JSON 对象）合并到请求体顶层，同名字段以额外参数为准；
// - 带 stream_options.include_usage 获取用量；服务不认识这个参数时去掉重试一次并记住该地址，用量改为按字数估算；
// - 业务调用记入用量统计（store/usage），独立的连接测试除外。
import { settings, type AiSettings } from "./settings";
import { estimateTokens, recordUsage, type AiPurpose } from "./store/usage";
import { log } from "./log";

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

export function aiConfigured(): boolean {
  return !!settings().ai.endpoint.trim();
}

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

export function chat(opts: ChatOptions): Promise<string> {
  return requestChat(opts, settings().ai);
}

/** 测试只使用草稿中的连接参数。固定短消息，避免带出用户提示词、查询历史或自定义 messages。 */
export async function testAiConnection(connection: Connection, signal: AbortSignal): Promise<void> {
  const response = await requestChat(
    { system: "Reply with OK.", user: "Test", purpose: "test", temperature: 0.3, signal, idleTimeoutMs: 15_000 },
    { ...connection, maxTokens: 64, extraParams: "" }
  );
  if (!response.trim()) throw new Error("empty-response");
}

async function requestChat(
  opts: Omit<ChatOptions, "purpose"> & { purpose: AiPurpose | "test" },
  config: Connection & Pick<AiSettings, "maxTokens" | "extraParams">
): Promise<string> {
  const { endpoint, apiKey, model, maxTokens, extraParams } = config;
  if (!endpoint.trim()) throw new Error("ai-not-configured");
  const url = endpoint.trim().replace(/\/+$/, "") + "/chat/completions";
  const extra = parseExtraParams(extraParams) ?? {};
  const userSetsStreamOptions = "stream_options" in extra;
  const rid = ++requestCounter;
  const started = Date.now();
  const ms = () => Date.now() - started;
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    /* 地址不合法：fetch 会报错 */
  }
  log("ai", "start", { rid, purpose: opts.purpose, host, model, user: opts.user.length, system: opts.system.length, image: opts.image?.length });

  const userContent = opts.image
    ? [
        { type: "text", text: opts.user },
        { type: "image_url", image_url: { url: opts.image } },
      ]
    : opts.user;
  const buildBody = (withUsage: boolean) =>
    JSON.stringify({
      model,
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: userContent },
      ],
      stream: true,
      temperature: opts.temperature,
      max_tokens: maxTokens,
      ...(withUsage ? { stream_options: { include_usage: true } } : {}),
      ...extra,
    });
  // 空闲超时：调用方的中止（弹框关闭）照常生效；另外每收到一块数据就重新计时，
  // 超过 AI_IDLE_TIMEOUT_MS 一点数据都没有就中止，报 ai-timeout
  const ctrl = new AbortController();
  let timedOut = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const touch = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, opts.idleTimeoutMs ?? AI_IDLE_TIMEOUT_MS);
  };
  const stopIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  };
  const callerAbort = () => {
    log("ai", "caller-abort", { rid, ms: ms() });
    ctrl.abort();
  };
  if (opts.signal?.aborted) callerAbort();
  else opts.signal?.addEventListener("abort", callerAbort);

  const send = (withUsage: boolean) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: buildBody(withUsage),
      signal: ctrl.signal,
    });

  try {
    return await stream();
  } catch (e) {
    const error = timedOut ? "ai-timeout" : String((e as Error)?.message ?? e);
    log("ai", "fail", { rid, ms: ms(), error: opts.purpose === "test" ? "test-failed" : error, timedOut: timedOut || undefined });
    if (timedOut) throw new Error("ai-timeout");
    throw e;
  } finally {
    stopIdle();
    opts.signal?.removeEventListener("abort", callerAbort);
  }

  async function stream(): Promise<string> {
    touch();
    let withUsage = usageOptionRejected !== url && !userSetsStreamOptions;
    let res = await send(withUsage);
    if (!res.ok && withUsage) {
      const detail = await res.text().catch(() => "");
      if (/stream_options/i.test(detail)) {
        usageOptionRejected = url;
        withUsage = false;
        log("ai", "retry-without-usage", { rid, ms: ms() });
        res = await send(false);
      } else {
        throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
      }
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
    }
    if (!res.body) throw new Error("no-body");
    log("ai", "headers", { rid, ms: ms(), status: res.status });
    opts.onConnected?.();
    let sawThinking = false;

    const reader = res.body.getReader();
    // 中止（超时或弹框关闭）时直接取消读取：不指望 fetch 的 signal 一定能打断进行中的 read()
    const cancelRead = () => void reader.cancel().catch(() => {});
    if (ctrl.signal.aborted) cancelRead();
    else ctrl.signal.addEventListener("abort", cancelRead);
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    let streamError: string | undefined;
    let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
    const handleLine = (raw: string) => {
      const line = raw.trim();
      if (!line.startsWith("data:")) return;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return;
      try {
        const chunk = JSON.parse(payload);
        if (chunk.error) {
          streamError = chunk.error.message ?? String(chunk.error);
          return;
        }
        if (chunk.usage) usage = chunk.usage;
        // choices 可能为空数组（最后的 usage 块、心跳块）
        const choice = chunk.choices?.[0];
        if (choice?.usage) usage = choice.usage;
        const delta = choice?.delta?.content;
        if (typeof delta === "string" && delta) {
          if (!full) log("ai", "first-content", { rid, ms: ms() });
          full += delta;
          opts.onDelta?.(delta);
        } else if (!full && (choice?.delta?.reasoning_content || choice?.delta?.reasoning)) {
          if (!sawThinking) log("ai", "first-thinking", { rid, ms: ms() });
          sawThinking = true;
          opts.onThinking?.();
        }
      } catch {
        // 不完整或非 JSON 行：忽略
      }
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        touch();
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          handleLine(buffer.slice(0, nl));
          buffer = buffer.slice(nl + 1);
        }
      }
      if (buffer) handleLine(buffer);
    } finally {
      ctrl.signal.removeEventListener("abort", cancelRead);
      // 连接测试不计入查词等业务用量。
      if (opts.purpose !== "test") {
        if (usage?.prompt_tokens != null || usage?.completion_tokens != null)
          recordUsage(opts.purpose, usage.prompt_tokens ?? 0, usage.completion_tokens ?? 0, false);
        else
          recordUsage(
            opts.purpose,
            estimateTokens(opts.system) + estimateTokens(opts.user) + 8,
            estimateTokens(full),
            true
          );
      }
    }
    // 读取被取消时 read() 正常结束：按中止处理，不能当成「回复完了」
    if (ctrl.signal.aborted) throw new Error("aborted");
    if (streamError) throw new Error(streamError);
    log("ai", "done", {
      rid,
      ms: ms(),
      chars: full.length,
      promptTokens: usage?.prompt_tokens,
      completionTokens: usage?.completion_tokens,
    });
    return full;
  }
}
