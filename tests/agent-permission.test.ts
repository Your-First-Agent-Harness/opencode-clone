import { describe, expect, test } from "bun:test";
import { runAgentLoop, type ChatFn } from "../src/agent";
import type { ChatChunk, WireChatMessage } from "../src/provider";
import { PermissionPolicy, fixedPrompter } from "../src/permission";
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
function scripted(turns: ChatChunk[][]): ChatFn & { calls: { messages: WireChatMessage[] }[] } {
  let index = 0;
  const calls: { messages: WireChatMessage[] }[] = [];
  const fn = (async function* (_p: unknown, messages: WireChatMessage[]) {
    calls.push({ messages: [...messages] });
    for (const chunk of turns[Math.min(index, turns.length - 1)]) yield chunk;
    index++;
  }) as unknown as ChatFn;
  return Object.assign(fn, { calls });
}

function recordingTool(name: string): { tool: ToolDefinition; ran: () => boolean } {
  let calls = 0;
  const tool: ToolDefinition = {
    name,
    description: name,
    parameters: {},
    async execute() {
      calls++;
      return { ok: true, output: `${name} output` };
    },
  };
  return { tool, ran: () => calls > 0 };
}

describe("agent loop permission切面", () => {
  test("deny verdict skips tool execution and feeds the refusal back", async () => {
    const { tool, ran } = recordingTool("bash");
    const registry = new ToolRegistry();
    registry.register(tool);
    const policy = new PermissionPolicy({
      rules: [{ tool: "bash", decision: "deny" }],
    });
    const chat = scripted([toolTurn("c1", "bash", {}), textTurn("understood")]);

    const result = await runAgentLoop({ ...base, registry, policy, prompt: "go", chat });

    expect(ran()).toBe(false);
    expect(result.steps[0].toolCalls[0].result.ok).toBe(false);
    expect(result.steps[0].toolCalls[0].result.error).toContain("permission denied");

    // 第二轮请求的 tool 消息必须携带拒绝原因,模型才能换路径
    const secondMessages = chat.calls[1].messages;
    const toolMessage = secondMessages.find((m) => m.role === "tool") as { content: string };
    expect(toolMessage.content).toContain("permission denied by policy: bash");
  });

  test("allow verdict executes the tool normally", async () => {
    const { tool, ran } = recordingTool("bash");
    const registry = new ToolRegistry();
    registry.register(tool);
    const policy = new PermissionPolicy({
      rules: [{ tool: "bash", decision: "allow" }],
      defaultDecision: "deny",
    });
    const chat = scripted([toolTurn("c1", "bash", {}), textTurn("done")]);

    const result = await runAgentLoop({ ...base, registry, policy, prompt: "go", chat });

    expect(ran()).toBe(true);
    expect(result.steps[0].toolCalls[0].result.ok).toBe(true);
  });

  test("ask is resolved by the prompter and a denial still blocks execution", async () => {
    const { tool, ran } = recordingTool("edit");
    const registry = new ToolRegistry();
    registry.register(tool);
    const policy = new PermissionPolicy({
      rules: [{ tool: "edit", decision: "ask" }],
      prompter: fixedPrompter("deny"),
    });
    const chat = scripted([toolTurn("c1", "edit", {}), textTurn("ok")]);

    const result = await runAgentLoop({ ...base, registry, policy, prompt: "go", chat });

    expect(ran()).toBe(false);
    expect(result.steps[0].toolCalls[0].result.error).toContain("permission denied");
  });

  test("without a policy the loop keeps the legacy all-allow behavior", async () => {
    const { tool, ran } = recordingTool("bash");
    const registry = new ToolRegistry();
    registry.register(tool);
    const chat = scripted([toolTurn("c1", "bash", {}), textTurn("done")]);

    const result = await runAgentLoop({ ...base, registry, prompt: "go", chat });
    expect(ran()).toBe(true);
    expect(result.steps[0].toolCalls[0].result.ok).toBe(true);
  });
});
