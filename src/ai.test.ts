// AI 流式调用：服务卡住时按空闲超时放弃；推理模型先思考再出正文。
// 用假的 fetch 返回可控的事件流，不连网络。
import { expect, test } from "nsh/test";
import { chat } from "./ai";
import { updateSettings } from "./settings";

const enc = new TextEncoder();
const event = (o: object) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);

/** 换掉 fetch：返回由 start 控制的事件流 */
function withStream(start: (c: ReadableStreamDefaultController<Uint8Array>) => void) {
  const real = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(new ReadableStream<Uint8Array>({ start }), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    })) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

function configure() {
  updateSettings((s) => ({ ...s, ai: { ...s.ai, endpoint: "https://ai.example.com/v1" } }));
}

test("服务连上后一直不发数据：空闲超时报 ai-timeout，不会一直等", async () => {
  configure();
  const restore = withStream(() => {
    /* 一个字节都不发 */
  });
  try {
    const started = Date.now();
    let error = "";
    await chat({ system: "s", user: "u", purpose: "lookup", temperature: 0, idleTimeoutMs: 200 }).catch(
      (e: Error) => (error = e.message)
    );
    expect(error).toBe("ai-timeout");
    expect(Date.now() - started).toBeLessThan(3000);
  } finally {
    restore();
  }
});

test("推理模型：先报「思考中」，正文到了照常返回；思考期间有数据就不算超时", async () => {
  configure();
  const restore = withStream((c) => {
    let i = 0;
    // 每 100ms 一块思考内容，共 5 块（500ms，超过 300ms 的空闲超时），然后出正文
    const timer = setInterval(() => {
      if (i < 5) c.enqueue(event({ choices: [{ delta: { reasoning_content: "想" } }] }));
      else {
        clearInterval(timer);
        c.enqueue(event({ choices: [{ delta: { content: "测试指南" } }] }));
        c.enqueue(enc.encode("data: [DONE]\n\n"));
        c.close();
      }
      i++;
    }, 100);
  });
  try {
    let thinking = 0;
    const text = await chat({
      system: "s",
      user: "u",
      purpose: "lookup",
      temperature: 0,
      idleTimeoutMs: 300,
      onThinking: () => thinking++,
    });
    expect(text).toBe("测试指南");
    expect(thinking).toBe(5);
  } finally {
    restore();
  }
});

test("调用方中止（弹框关闭）仍按中止处理，不报超时", async () => {
  configure();
  const restore = withStream(() => {});
  try {
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 50);
    let error = "";
    await chat({ system: "s", user: "u", purpose: "lookup", temperature: 0, signal: abort.signal, idleTimeoutMs: 5000 }).catch(
      (e: Error) => (error = e.message || String(e))
    );
    expect(error).not.toBe("ai-timeout");
    expect(error).not.toBe("");
  } finally {
    restore();
  }
});

test("带图片（截图识字）：user 消息是 text + image_url 两段；不带图片时仍是纯文本", async () => {
  configure();
  const real = globalThis.fetch;
  const bodies: any[] = [];
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(event({ choices: [{ delta: { content: "hello" } }] }));
          c.enqueue(enc.encode("data: [DONE]\n\n"));
          c.close();
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } }
    );
  }) as unknown as typeof fetch;
  try {
    const image = "data:image/png;base64,AAAA";
    expect(await chat({ system: "s", user: "read it", purpose: "ocr", temperature: 0, image })).toBe("hello");
    expect(bodies[0].messages[1].content).toEqual([
      { type: "text", text: "read it" },
      { type: "image_url", image_url: { url: image } },
    ]);
    await chat({ system: "s", user: "plain", purpose: "lookup", temperature: 0 });
    expect(bodies[1].messages[1].content).toBe("plain");
  } finally {
    globalThis.fetch = real;
  }
});
