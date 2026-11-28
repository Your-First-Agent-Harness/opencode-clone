import { describe, expect, test } from "bun:test";
import { runAgentLoop, type ChatFn } from "../src/agent";
import type { ChatChunk, WireChatMessage } from "../src/provider";
import type { StreamChatOptions } from "../src/provider";
import { ToolRegistry, type ToolDefinition } from "../src/tool";

const provider = { baseUrl: "https://mock.test/v1", apiKey: "sk-mock", model: "mock-model" };

function toolTurn(id: string, name: string, args: unknown): ChatChunk[] {
  return [
    { type: "tool-call-delta", toolCallId: id, name, argumentsJson: JSON.stringify(args) },
    { type: "done", finishReason: "tool-calls" },
  ];
}

function textTurn(text: string): ChatChunk[] {
  return [
    { type: "text-delta", text },
    { type: "done", finishReason: "stop" },
  ];
}

interface RecordedCall {
  messages: WireChatMessage[];
  options: StreamChatOptions;
}

/** 按回合吐出预录 chunk 的 chat 替身,并记录每次请求的消息与选项 */
function scriptedChat(turns: ChatChunk[][]): ChatFn & { calls: RecordedCall[] } {
  let index = 0;
  const calls: RecordedCall[] = [];
  const fn = (async function* (
    _provider: unknown,
    messages: WireChatMessage[],
    options: StreamChatOptions,
  ) {
    calls.push({ messages: [...messages], options });
    for (const chunk of turns[Math.min(index, turns.length - 1)]) yield chunk;
    index++;
  }) as unknown as ChatFn;
  return Object.assign(fn, { calls });
}

function registryWithRecord(): { registry: ToolRegistry; seen: unknown[] } {
  const seen: unknown[] = [];
  const recordTool: ToolDefinition = {
    name: "record",
    description: "records the given note",
    parameters: { note: { type: "string" } },
    async execute(input) {
      seen.push(input);
      return { ok: true, output: `recorded: ${String(input.note)}` };
    },
  };
  const registry = new ToolRegistry();
  registry.register(recordTool);
  return { registry, seen };
}

const baseOptions = {
  provider,
  cwd: "/tmp/project",
  maxChars: 20_000,
  maxSteps: 5,
};

describe("runAgentLoop", () => {
  test("single text turn finishes without invoking tools", async () => {
    const chat = scriptedChat([textTurn("pong")]);
    const { registry } = registryWithRecord();
    const result = await runAgentLoop({ ...baseOptions, registry, prompt: "hi", chat });

    expect(result.stopReason).toBe("finished");
    expect(result.finalText).toBe("pong");
    expect(result.steps).toHaveLength(0);
  });

  test("tool call is executed and its result is fed back before the final answer", async () => {
    const chat = scriptedChat([
      toolTurn("call_1", "record", { note: "hello" }),
      textTurn("done"),
    ]);
    const { registry, seen } = registryWithRecord();

    const result = await runAgentLoop({ ...baseOptions, registry, prompt: "record this", chat });

    expect(result.stopReason).toBe("finished");
    expect(seen).toEqual([{ note: "hello" }]);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].toolCalls[0].result.ok).toBe(true);

    // 第二轮请求必须携带 assistant tool_calls 与 tool 结果消息
    const secondRequest = chat.calls[1].messages;
    expect(secondRequest.some((m) => m.role === "assistant" && m.tool_calls?.[0]?.id === "call_1")).toBe(true);
    const toolMessage = secondRequest.find((m) => m.role === "tool");
    expect(toolMessage?.tool_call_id).toBe("call_1");
    expect(toolMessage?.content).toContain("recorded: hello");
  });

  test("tool definitions are passed on every request", async () => {
    const chat = scriptedChat([textTurn("ok")]);
    const { registry } = registryWithRecord();
    await runAgentLoop({ ...baseOptions, registry, prompt: "hi", chat });
    expect(chat.calls[0].options.tools).toEqual(registry.definitions());
  });

  test("system prompt is injected as the first message", async () => {
    const chat = scriptedChat([textTurn("ok")]);
    const { registry } = registryWithRecord();
    await runAgentLoop({ ...baseOptions, registry, prompt: "hi", systemPrompt: "be brief", chat });
    expect(chat.calls[0].messages[0]).toEqual({ role: "system", content: "be brief" });
  });

  test("loop stops with max-steps when the model keeps calling tools", async () => {
    const chat = scriptedChat([toolTurn("c", "record", { note: "x" })]);
    const { registry, seen } = registryWithRecord();
    const result = await runAgentLoop({
      ...baseOptions,
      registry,
      prompt: "loop",
      maxSteps: 2,
      chat,
    });
    expect(result.stopReason).toBe("max-steps");
    expect(seen).toHaveLength(2);
    expect(result.steps).toHaveLength(2);
  });

  test("malformed tool arguments become a tool error message, not a crash", async () => {
    const badChunk: ChatChunk[] = [
      { type: "tool-call-delta", toolCallId: "bad", name: "record", argumentsJson: "{oops" },
      { type: "done", finishReason: "tool-calls" },
    ];
    const chat = scriptedChat([badChunk, textTurn("recovered")]);
    const { registry } = registryWithRecord();
    const result = await runAgentLoop({ ...baseOptions, registry, prompt: "x", chat });

    expect(result.stopReason).toBe("finished");
    const errorMessage = chat.calls[1].messages.find((m) => m.role === "tool");
    expect(String(errorMessage?.content)).toContain("not valid JSON");
  });

  test("a failed tool result is fed back and the loop continues", async () => {
    const failingTool: ToolDefinition = {
      name: "flaky",
      description: "always fails",
      parameters: {},
      async execute() {
        return { ok: false, output: "partial", error: "boom" };
      },
    };
    const registry = new ToolRegistry();
    registry.register(failingTool);
    const chat = scriptedChat([
      toolTurn("f1", "flaky", {}),
      textTurn("noted the failure"),
    ]);

    const result = await runAgentLoop({ ...baseOptions, registry, prompt: "try", chat });
    expect(result.steps[0].toolCalls[0].result.ok).toBe(false);
    const fedBack = chat.calls[1].messages.find((m) => m.role === "tool");
    expect(String(fedBack?.content)).toContain("partial");
    expect(String(fedBack?.content)).toContain("boom");
    expect(result.finalText).toBe("noted the failure");
  });
});
