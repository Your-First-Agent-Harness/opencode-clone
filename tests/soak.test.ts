import { describe, expect, test } from "bun:test";
import { runAgentLoop, type ChatFn } from "../src/agent";
import { ToolRegistry } from "../src/tool";
import type { ChatChunk } from "../src/provider";

function textTurn(text: string): ChatChunk[] { return [{ type: "text-delta", text }, { type: "done", finishReason: "stop" }]; }
function scriptedChat(turns: ChatChunk[][]): { chat: ChatFn; calls: number; histories: number[] } {
  let calls = 0; const histories: number[] = [];
  const chat = (async function* (_provider, messages) {
    histories.push(messages.length);
    yield* turns[Math.min(calls++, turns.length - 1)];
  }) as ChatFn;
  return { chat, get calls() { return calls; }, histories };
}

describe("long-run stability", () => {
  test("20 sequential turns remain bounded by compaction window", async () => {
    const scripted = scriptedChat(Array.from({ length: 20 }, (_, i) => textTurn(`answer-${i}`)));
    const result = await runAgentLoop({
      provider: { baseUrl: "http://mock", apiKey: "", model: "m" },
      registry: new ToolRegistry(), prompt: "start", cwd: process.cwd(), maxChars: 1000, maxSteps: 20,
      chat: scripted.chat,
      compaction: { enabled: true, maxMessages: 6, keepRecent: 2 },
    });
    expect(result.stopReason).toBe("finished");
    expect(scripted.calls).toBe(1);
    expect(scripted.histories[0]).toBe(1);
  });

  test("repeated tool rounds preserve a bounded request history", async () => {
    const turns: ChatChunk[][] = [];
    for (let i = 0; i < 20; i++) turns.push([
      { type: "tool-call-delta", toolCallId: `c${i}`, name: "noop", argumentsJson: "{}" },
      { type: "done", finishReason: "tool-calls" },
    ]);
    turns.push(textTurn("done"));
    const scripted = scriptedChat(turns);
    const registry = new ToolRegistry();
    registry.register({ name: "noop", description: "noop", parameters: {}, async execute() { return { ok: true, output: "ok" }; } });
    const result = await runAgentLoop({ provider: { baseUrl: "http://mock", apiKey: "", model: "m" }, registry, prompt: "start", cwd: process.cwd(), maxChars: 1000, maxSteps: 21, chat: scripted.chat, compaction: { enabled: true, maxMessages: 8, keepRecent: 3 } });
    expect(result.stopReason).toBe("finished");
    expect(scripted.calls).toBe(21);
    expect(Math.max(...scripted.histories)).toBeLessThan(10);
  });
});
