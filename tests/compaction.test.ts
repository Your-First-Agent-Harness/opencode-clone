import { describe, expect, test } from "bun:test";
import { runAgentLoop, type ChatFn } from "../src/agent";
import type { ChatChunk, WireChatMessage } from "../src/provider";
import { compactMessages, estimateTokens, shouldCompact } from "../src/session/compaction";
import type { CompactionConfig } from "../src/config";
import { ToolRegistry } from "../src/tool";

const config: CompactionConfig = { enabled: true, maxMessages: 10, keepRecent: 4 };

function user(content: string): WireChatMessage {
  return { role: "user", content };
}
function assistant(content: string): WireChatMessage {
  return { role: "assistant", content };
}

describe("shouldCompact", () => {
  test("triggers at threshold and stays quiet below it", () => {
    const messages = Array.from({ length: 10 }, (_, i) => user(`u${i}`));
    expect(shouldCompact(messages, config)).toBe(true);
    expect(shouldCompact(messages.slice(0, 9), config)).toBe(false);
  });

  test("disabled config never compacts", () => {
    const messages = Array.from({ length: 50 }, () => user("x"));
    expect(shouldCompact(messages, { ...config, enabled: false })).toBe(false);
  });
});

describe("compactMessages", () => {
  test("keeps leading system and the most recent messages", () => {
    const messages: WireChatMessage[] = [
      { role: "system", content: "be brief" },
      ...Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? user(`request ${i}`) : assistant(`reply ${i}`))),
    ];
    const compacted = compactMessages(messages, config);

    expect(compacted[0]).toEqual({ role: "system", content: "be brief" });
    expect(compacted[1].role).toBe("system");
    expect(compacted[1].content).toContain("[compacted earlier context");
    // 1 leading system + 1 summary + 4 recent
    expect(compacted).toHaveLength(6);
    expect(compacted.slice(-4)).toEqual(messages.slice(-4));
  });

  test("summary carries counts and earliest user requests", () => {
    const messages: WireChatMessage[] = [
      user("first task"),
      assistant("ok"),
      user("second task"),
      ...Array.from({ length: 8 }, (_, i) => user(`filler ${i}`)),
    ];
    const compacted = compactMessages(messages, config);
    const summary = compacted.find((m) => typeof m.content === "string" && m.content.includes("compacted"));
    expect(summary?.content).toContain("user turns:");
    expect(summary?.content).toContain('"first task"');
  });

  test("is idempotent: compacted output no longer crosses the threshold", () => {
    const messages = Array.from({ length: 40 }, (_, i) => user(`u${i}`));
    const once = compactMessages(messages, config);
    expect(shouldCompact(once, config)).toBe(false);
    expect(compactMessages(once, config)).toEqual(once);
  });

  test("returns input unchanged when compaction is not due", () => {
    const messages = [user("a"), assistant("b")];
    expect(compactMessages(messages, config)).toBe(messages);
  });
});

describe("token estimate", () => {
  test("counts content and tool call arguments", () => {
    const messages: WireChatMessage[] = [
      { role: "user", content: "abcd" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "c1", type: "function", function: { name: "bash", arguments: '{"command":"ls"}' } },
        ],
      },
    ];
    expect(estimateTokens(messages)).toBeGreaterThan(0);
    expect(estimateTokens([])).toBe(0);
  });
});

describe("loop integration", () => {
  test("long history is compacted before the provider request", async () => {
    const seenLengths: number[] = [];
    const chat = (async function* (_p: unknown, messages: WireChatMessage[]) {
      seenLengths.push(messages.length);
      const chunks: ChatChunk[] = [
        { type: "text-delta", text: "done" },
        { type: "done", finishReason: "stop" },
      ];
      for (const chunk of chunks) yield chunk;
    }) as unknown as ChatFn;

    const history = Array.from({ length: 20 }, (_, i) =>
      i % 2 === 0 ? user(`request ${i}`) : assistant(`reply ${i}`),
    );

    await runAgentLoop({
      provider: { baseUrl: "https://mock.test/v1", apiKey: "sk", model: "m" },
      registry: new ToolRegistry(),
      prompt: "one more",
      cwd: "/tmp",
      maxChars: 1000,
      maxSteps: 3,
      compaction: config,
      initialMessages: history,
      chat,
    });

    // 20 历史 + 1 新 user = 21,超过阈值 10,请求前被压缩
    expect(seenLengths[0]).toBeLessThan(21);
    expect(seenLengths[0]).toBeLessThanOrEqual(config.keepRecent + 2);
  });
});
