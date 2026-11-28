import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ChatStreamParser, ProviderError, iterSseData, streamChat } from "../src/provider";
import type { ChatChunk, ChatMessage } from "../src/provider";

const textFixture = await Bun.file(new URL("./fixtures/chat-stream-text.sse", import.meta.url)).text();
const toolFixture = await Bun.file(
  new URL("./fixtures/chat-stream-toolcall.sse", import.meta.url),
).text();

const provider = { baseUrl: "https://api.example.test/v1/", apiKey: "sk-test", model: "mock-model" };
const messages: ChatMessage[] = [{ role: "user", content: "say pong" }];

let originalFetch: typeof fetch;
beforeEach(() => {
  originalFetch = globalThis.fetch;
});
// Bun 的 fetch 含 preconnect 等静态成员,测试替身统一经 unknown 二次转换
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function sseResponse(body: string, splitBytes?: number): Response {
  if (!splitBytes) return new Response(body, { headers: { "content-type": "text/event-stream" } });
  // 模拟真实网络:把报文切成小块,验证半行 buffer 重组
  const encoder = new TextEncoder();
  const bytes = encoder.encode(body);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += splitBytes) {
    chunks.push(bytes.slice(i, i + splitBytes));
  }
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream" } });
}

describe("streamChat text stream", () => {
  test("parses text deltas and done over a normal response", async () => {
    globalThis.fetch = (async () => sseResponse(textFixture)) as unknown as typeof fetch;
    const chunks: ChatChunk[] = [];
    for await (const chunk of streamChat(provider, messages)) chunks.push(chunk);

    const text = chunks.filter((c) => c.type === "text-delta").map((c) => (c as { text: string }).text).join("");
    expect(text).toBe("pong");
    expect(chunks.at(-1)).toEqual({ type: "done", finishReason: "stop" });
  });

  test("reassembles frames split across tiny network chunks", async () => {
    globalThis.fetch = (async () => sseResponse(textFixture, 7)) as unknown as typeof fetch;
    const chunks: ChatChunk[] = [];
    for await (const chunk of streamChat(provider, messages)) chunks.push(chunk);
    expect(chunks.filter((c) => c.type === "text-delta")).toHaveLength(2);
    expect(chunks.at(-1)).toEqual({ type: "done", finishReason: "stop" });
  });

  test("sends correct URL, auth header and streaming body", async () => {
    let captured: { url?: string; init?: RequestInit } = {};
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      captured = { url: String(url), init };
      return sseResponse(textFixture);
    }) as unknown as typeof fetch;

    await Array.fromAsync(streamChat(provider, messages));

    expect(captured.url).toBe("https://api.example.test/v1/chat/completions");
    const headers = captured.init!.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer sk-test");
    const body = JSON.parse(captured.init!.body as string);
    expect(body.stream).toBe(true);
    expect(body.model).toBe("mock-model");
    expect(body.messages).toEqual([{ role: "user", content: "say pong" }]);
  });
});

describe("streamChat tool calls", () => {
  test("accumulates fragmented tool arguments into complete JSON", async () => {
    globalThis.fetch = (async () => sseResponse(toolFixture, 13)) as unknown as typeof fetch;
    const toolChunks: Extract<ChatChunk, { type: "tool-call-delta" }>[] = [];
    let finish: ChatChunk | undefined;
    for await (const chunk of streamChat(provider, messages)) {
      if (chunk.type === "tool-call-delta") toolChunks.push(chunk);
      if (chunk.type === "done") finish = chunk;
    }

    expect(toolChunks).toHaveLength(3);
    const last = toolChunks.at(-1)!;
    expect(last.toolCallId).toBe("call_abc123");
    expect(last.name).toBe("bash");
    expect(JSON.parse(last.argumentsJson)).toEqual({ command: "ls -la" });
    expect(finish).toEqual({ type: "done", finishReason: "tool-calls" });
  });
});

describe("streamChat errors", () => {
  test("wraps non-2xx responses in ProviderError with status", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: "rate limited" }), { status: 429 })) as unknown as typeof fetch;
    // 显式关闭重试:本测试只验证错误包装,退避路径在 retry.test.ts 覆盖
    const noRetry = { retry: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 1 } };
    await expect(Array.fromAsync(streamChat(provider, messages, noRetry))).rejects.toBeInstanceOf(
      ProviderError,
    );
    await expect(Array.fromAsync(streamChat(provider, messages, noRetry))).rejects.toMatchObject({
      status: 429,
    });
  });

  test("omits authorization header when no api key", async () => {
    let captured: RequestInit | undefined;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      captured = init;
      return sseResponse(textFixture);
    }) as unknown as typeof fetch;
    await Array.fromAsync(streamChat({ ...provider, apiKey: "" }, messages));
    expect((captured!.headers as Record<string, string>).authorization).toBeUndefined();
  });
});

describe("ChatStreamParser resilience", () => {
  test("skips malformed frames instead of killing the stream", () => {
    const parser = new ChatStreamParser();
    expect(parser.push("not-json")).toEqual([]);
    expect(parser.push("data: oops".replace("data: ", ""))).toEqual([]);
  });

  test("iterSseData ignores comment and non-data lines", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(": ping\n\ndata: a\n\nid: x\ndata: b\n\n"),
        );
        controller.close();
      },
    });
    const collected: string[] = [];
    for await (const data of iterSseData(stream)) collected.push(data);
    expect(collected).toEqual(["a", "b"]);
  });
});
