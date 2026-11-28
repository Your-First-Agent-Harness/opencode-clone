import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  ProviderError,
  computeBackoff,
  isRetriableStatus,
  parseRetryAfter,
  streamChat,
  withRetry,
  type RetryEvent,
} from "../src/provider";
import type { ChatMessage } from "../src/provider";

const noSleep = async (): Promise<void> => {};
const baseRetry = { maxRetries: 3, baseDelayMs: 500, maxDelayMs: 8_000 };

describe("error classification", () => {
  test("retriable statuses are exactly 429 and the transient 5xx set", () => {
    for (const status of [429, 500, 502, 503, 504]) expect(isRetriableStatus(status)).toBe(true);
    for (const status of [400, 401, 403, 404, 409, 501]) expect(isRetriableStatus(status)).toBe(false);
  });

  test("ProviderError marks itself with the same classification", () => {
    expect(new ProviderError(429, "x").retriable).toBe(true);
    expect(new ProviderError(503, "x").retriable).toBe(true);
    expect(new ProviderError(400, "x").retriable).toBe(false);
    expect(new ProviderError(501, "x").retriable).toBe(false);
  });
});

describe("parseRetryAfter", () => {
  test("accepts integer seconds", () => {
    expect(parseRetryAfter("2", 0)).toBe(2000);
    expect(parseRetryAfter("0", 0)).toBe(0);
  });

  test("accepts an HTTP-date relative to now", () => {
    const now = Date.parse("Wed, 21 Oct 2026 07:28:00 GMT");
    expect(parseRetryAfter("Wed, 21 Oct 2026 07:28:05 GMT", now)).toBe(5000);
  });

  test("unparseable header yields undefined", () => {
    expect(parseRetryAfter("soon", 0)).toBeUndefined();
    expect(parseRetryAfter(null, 0)).toBeUndefined();
    expect(parseRetryAfter(undefined, 0)).toBeUndefined();
  });
});

describe("computeBackoff", () => {
  test("full jitter with random=0 returns zero and random=1 returns the capped exponential", () => {
    expect(computeBackoff(0, baseRetry, { random: () => 0 })).toBe(0);
    expect(computeBackoff(1, baseRetry, { random: () => 1 })).toBe(1000); // 500 * 2^1
    expect(computeBackoff(10, baseRetry, { random: () => 1 })).toBe(8_000); // maxDelay 封顶
  });

  test("Retry-After acts as a floor but stays under maxDelay", () => {
    expect(computeBackoff(0, baseRetry, { random: () => 0, retryAfterMs: 1500 })).toBe(1500);
    expect(computeBackoff(0, { ...baseRetry, maxDelayMs: 1000 }, {
      random: () => 0,
      retryAfterMs: 5000,
    })).toBe(1000);
  });
});

describe("withRetry", () => {
  test("success on first attempt emits no retry events", async () => {
    const events: RetryEvent[] = [];
    const result = await withRetry(async () => "ok", {
      ...baseRetry,
      sleep: noSleep,
      onRetry: (e) => events.push(e),
    });
    expect(result).toBe("ok");
    expect(events).toEqual([]);
  });

  test("retries 429 failures then succeeds, with ordered events", async () => {
    const events: RetryEvent[] = [];
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls++;
        if (calls < 3) throw new ProviderError(429, "rate limited");
        return "recovered";
      },
      { ...baseRetry, sleep: noSleep, onRetry: (e) => events.push(e) },
    );
    expect(result).toBe("recovered");
    expect(calls).toBe(3);
    expect(events.map((e) => e.attempt)).toEqual([1, 2]);
    expect(events.every((e) => e.reason === "HTTP 429")).toBe(true);
  });

  test("a non-retriable 4xx fails immediately without sleeping", async () => {
    let calls = 0;
    let slept = false;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw new ProviderError(400, "bad request");
        },
        {
          ...baseRetry,
          sleep: async () => {
            slept = true;
          },
        },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(calls).toBe(1);
    expect(slept).toBe(false);
  });

  test("exhausting the budget rethrows the last error", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw new ProviderError(503, "unavailable");
        },
        { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 1, sleep: noSleep },
      ),
    ).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toBe(3); // 1 初始 + 2 重试
  });

  test("network TypeErrors are treated as retriable", async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls++;
        if (calls === 1) throw new TypeError("fetch failed");
        return "online";
      },
      { ...baseRetry, sleep: noSleep },
    );
    expect(result).toBe("online");
    expect(calls).toBe(2);
  });

  test("an already-aborted signal stops before the first call", async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          return "x";
        },
        { ...baseRetry, sleep: noSleep, signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toBe(0);
  });
});

// ---- streamChat 边界的故障注入 ----

const provider = { baseUrl: "https://api.example.test/v1", apiKey: "sk-test", model: "m" };
const messages: ChatMessage[] = [{ role: "user", content: "say pong" }];
const textFixture = await Bun.file(
  new URL("./fixtures/chat-stream-text.sse", import.meta.url),
).text();

let originalFetch: typeof fetch;
beforeEach(() => {
  originalFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function sseResponse(): Response {
  return new Response(textFixture, { headers: { "content-type": "text/event-stream" } });
}

function errorResponse(status: number, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: "fault" }), { status, headers });
}

describe("streamChat fault injection", () => {
  test("survives two 429s and delivers the stream on the third attempt", async () => {
    let calls = 0;
    const events: RetryEvent[] = [];
    globalThis.fetch = (async () => {
      calls++;
      return calls <= 2 ? errorResponse(429) : sseResponse();
    }) as unknown as typeof fetch;

    const chunks = await Array.fromAsync(
      streamChat(provider, messages, { retry: baseRetry, sleep: noSleep, onRetry: (e) => events.push(e) }),
    );

    expect(calls).toBe(3);
    expect(events).toHaveLength(2);
    expect(chunks.at(-1)).toEqual({ type: "done", finishReason: "stop" });
  });

  test("Retry-After header becomes the backoff floor", async () => {
    const events: RetryEvent[] = [];
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return calls === 1 ? errorResponse(429, { "retry-after": "1" }) : sseResponse();
    }) as unknown as typeof fetch;

    await Array.fromAsync(
      streamChat(provider, messages, {
        retry: { ...baseRetry, maxDelayMs: 5_000 },
        sleep: noSleep,
        onRetry: (e) => events.push(e),
      }),
    );
    expect(events[0].delayMs).toBeGreaterThanOrEqual(1000);
  });

  test("a 400 response costs exactly one fetch and rejects", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return errorResponse(400);
    }) as unknown as typeof fetch;

    await expect(
      Array.fromAsync(streamChat(provider, messages, { retry: baseRetry, sleep: noSleep })),
    ).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toBe(1);
  });

  test("a dropped connection (TypeError) is retried transparently", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) throw new TypeError("network reset");
      return sseResponse();
    }) as unknown as typeof fetch;

    const chunks = await Array.fromAsync(
      streamChat(provider, messages, { retry: baseRetry, sleep: noSleep }),
    );
    expect(calls).toBe(2);
    expect(chunks.at(-1)).toEqual({ type: "done", finishReason: "stop" });
  });
});
