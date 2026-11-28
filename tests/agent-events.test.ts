import { describe, expect, test } from "bun:test";
import { runAgentLoop, type AgentEvent, type ChatFn } from "../src/agent";
import type { ChatChunk, WireChatMessage } from "../src/provider";
import type { StreamChatOptions } from "../src/provider";
import { createConsoleRenderer } from "../src/cli/render";
import { ToolRegistry, type ToolDefinition } from "../src/tool";

const provider = { baseUrl: "https://mock.test/v1", apiKey: "sk-mock", model: "mock-model" };
const base = { provider, cwd: "/tmp/project", maxChars: 20_000, maxSteps: 5 };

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

function scripted(turns: ChatChunk[][], options?: { abortOnRequest?: boolean }): ChatFn {
  let index = 0;
  return (async function* (
    _p: unknown,
    _m: WireChatMessage[],
    opts: StreamChatOptions,
  ) {
    if (options?.abortOnRequest && opts.signal?.aborted) {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    }
    for (const chunk of turns[Math.min(index, turns.length - 1)]) yield chunk;
    index++;
  }) as unknown as ChatFn;
}

function registryWith(tool: ToolDefinition): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(tool);
  return registry;
}

describe("agent events", () => {
  test("emits step, text-delta, tool-start and tool-end in order", async () => {
    const events: AgentEvent[] = [];
    const registry = registryWith({
      name: "ping",
      description: "ping",
      parameters: {},
      async execute() {
        return { ok: true, output: "pong" };
      },
    });
    const chat = scripted([toolTurn("c1", "ping", {}), textTurn("all done")]);

    const result = await runAgentLoop({
      ...base,
      registry,
      prompt: "go",
      chat,
      onEvent: (e) => events.push(e),
    });

    expect(result.stopReason).toBe("finished");
    expect(events.map((e) => e.type)).toEqual([
      "step",
      "tool-start",
      "tool-end",
      "step",
      "text-delta",
    ]);
    const toolEnd = events.find((e) => e.type === "tool-end");
    expect(toolEnd).toMatchObject({ type: "tool-end", name: "ping" });
  });
});

describe("cancellation", () => {
  test("pre-aborted signal makes the chat throw AbortError and resolves as cancelled", async () => {
    const registry = registryWith({
      name: "ping",
      description: "ping",
      parameters: {},
      async execute() {
        return { ok: true, output: "pong" };
      },
    });
    const controller = new AbortController();
    controller.abort();
    const chat = scripted([textTurn("x")], { abortOnRequest: true });

    const result = await runAgentLoop({
      ...base,
      registry,
      prompt: "go",
      chat,
      signal: controller.signal,
    });
    expect(result.stopReason).toBe("cancelled");
    expect(result.steps).toEqual([]);
  });

  test("abort between tool calls stops before the next tool runs", async () => {
    let secondRan = false;
    const controller = new AbortController();
    const tools: ToolDefinition[] = [
      {
        name: "first",
        description: "first tool, triggers abort",
        parameters: {},
        async execute() {
          controller.abort();
          return { ok: true, output: "first done" };
        },
      },
      {
        name: "second",
        description: "should never run",
        parameters: {},
        async execute() {
          secondRan = true;
          return { ok: true, output: "second" };
        },
      },
    ];
    const registry = new ToolRegistry();
    tools.forEach((t) => registry.register(t));

    // 一个回合里模型同时调用两个工具
    const twoCalls: ChatChunk[] = [
      { type: "tool-call-delta", toolCallId: "a", name: "first", argumentsJson: "{}" },
      { type: "tool-call-delta", toolCallId: "b", name: "second", argumentsJson: "{}" },
      { type: "done", finishReason: "tool-calls" },
    ];
    const chat = scripted([twoCalls]);

    const result = await runAgentLoop({
      ...base,
      registry,
      prompt: "go",
      chat,
      signal: controller.signal,
    });

    expect(result.stopReason).toBe("cancelled");
    expect(secondRan).toBe(false);
    expect(result.steps).toHaveLength(0);
  });
});

describe("console renderer", () => {
  test("renders text inline and tool calls as status lines", () => {
    const chunks: string[] = [];
    const render = createConsoleRenderer({ write: (s) => chunks.push(s) });

    render({ type: "step", index: 1 });
    render({ type: "text-delta", text: "hello " });
    render({ type: "text-delta", text: "world" });
    render({
      type: "tool-start",
      toolCallId: "c1",
      name: "bash",
      argumentsJson: '{"command": "ls -la"}',
    });
    render({
      type: "tool-end",
      toolCallId: "c1",
      name: "bash",
      result: { ok: true, output: "files" },
    });

    const output = chunks.join("");
    expect(output).toContain("hello world");
    expect(output).toContain("[tool] bash({\"command\": \"ls -la\"})");
    expect(output).toContain("[tool] bash → ok");
    expect(output).not.toContain("step");
  });

  test("renders failed tool with its error message", () => {
    const chunks: string[] = [];
    const render = createConsoleRenderer({ write: (s) => chunks.push(s) });
    render({
      type: "tool-end",
      toolCallId: "c",
      name: "edit",
      result: { ok: false, output: "", error: "oldString not found" },
    });
    expect(chunks.join("")).toContain("error: oldString not found");
  });

  test("long argument previews are truncated", () => {
    const chunks: string[] = [];
    const render = createConsoleRenderer({ write: (s) => chunks.push(s) });
    render({
      type: "tool-start",
      toolCallId: "c",
      name: "write",
      argumentsJson: JSON.stringify({ content: "x".repeat(200) }),
    });
    const line = chunks.join("");
    expect(line).toContain("…");
    expect(line.length).toBeLessThan(160);
  });
});
