import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JsonlTraceSink } from "../src/observability";
import { streamChat } from "../src/provider";
import type { ChatMessage } from "../src/provider";

const fixture = await Bun.file(new URL("./fixtures/chat-stream-text.sse", import.meta.url)).text();
const provider = { baseUrl: "https://api.example.test/v1", apiKey: "sk-secret", model: "mock" };
const messages: ChatMessage[] = [{ role: "user", content: "hello" }];
let originalFetch: typeof fetch;
const dirs: string[] = [];

beforeEach(() => {
  originalFetch = globalThis.fetch;
});
afterEach(async () => {
  globalThis.fetch = originalFetch;
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

test("streamChat emits redacted request, response and stream-end trace entries", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "harness-provider-trace-"));
  dirs.push(dir);
  const sink = new JsonlTraceSink(path.join(dir, "trace.jsonl"));
  globalThis.fetch = (async () => new Response(fixture, { headers: { "content-type": "text/event-stream" } })) as unknown as typeof fetch;

  const chunks = await Array.fromAsync(streamChat(provider, messages, { trace: sink }));
  await sink.flush();
  const lines = (await fs.readFile(sink.path, "utf8")).trim().split("\n").map((line) => JSON.parse(line));

  expect(chunks.at(-1)).toEqual({ type: "done", finishReason: "stop" });
  expect(lines.map((line) => line.type)).toEqual(["http-request", "http-response", "stream-end"]);
  expect(JSON.stringify(lines)).not.toContain("sk-secret");
  expect(lines[0].headers.authorization).toBe("[redacted]");
});
