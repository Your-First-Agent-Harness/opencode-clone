import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import type { ChatFn } from "../src/agent";
import type { ChatChunk } from "../src/provider";
import { runRepl } from "../src/cli/repl";
import { fixedPrompter, PermissionPolicy } from "../src/permission";
import { SessionApp, SessionStore, messagesToWire } from "../src/session";
import { ToolRegistry, type ToolDefinition } from "../src/tool";
import type { HarnessConfig } from "../src/config";

let roots: string[] = [];

async function makeStore(): Promise<{ store: SessionStore; root: string }> {
  const root = await mkdtemp(path.join(tmpdir(), "harness-ts-repl-"));
  roots.push(root);
  return { store: new SessionStore(path.join(root, ".harness-ts", "sessions")), root };
}

afterEach(async () => {
  await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
  roots = [];
});

function textTurn(text: string): ChatChunk[] {
  return [
    { type: "text-delta", text },
    { type: "done", finishReason: "stop" },
  ];
}
function toolTurn(id: string, name: string, args: unknown): ChatChunk[] {
  return [
    { type: "tool-call-delta", toolCallId: id, name, argumentsJson: JSON.stringify(args) },
    { type: "done", finishReason: "tool-calls" },
  ];
}

function scripted(
  turns: ChatChunk[][],
): ChatFn & { requests: number; calls: { messages: unknown[] }[] } {
  let index = 0;
  const calls: { messages: unknown[] }[] = [];
  const fn = (async function* (_p: unknown, messages: unknown[]) {
    calls.push({ messages: [...messages] });
    for (const chunk of turns[Math.min(index, turns.length - 1)]) yield chunk;
    index++;
  }) as unknown as ChatFn;
  return Object.assign(fn, {
    get requests() {
      return index;
    },
    calls,
  });
}

function echoTool(): ToolDefinition {
  return {
    name: "echo",
    description: "echo",
    parameters: { text: { type: "string" } },
    async execute(input) {
      return { ok: true, output: `echo:${String(input.text)}` };
    },
  };
}

function config(model = "mock-model"): HarnessConfig {
  return {
    provider: { baseUrl: "https://mock.test/v1", apiKey: "sk", model },
    agent: { maxSteps: 5 },
    toolOutput: { maxChars: 20_000 },
    compaction: { enabled: false, maxMessages: 24, keepRecent: 8 },
    retry: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 1 },
    profiles: {},
    permission: { rules: [] },
  };
}

function memoryStream(): Writable {
  return new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
}

describe("runRepl", () => {
  test("runs one turn per input line and exits on /exit", async () => {
    const prompts: string[] = [];
    const input = Readable.from(["first task\n", "  \n", "/exit\n"]);
    const turns = await runRepl({
      input,
      output: memoryStream(),
      runTurn: async (p) => {
        prompts.push(p);
      },
    });
    expect(turns).toBe(1);
    expect(prompts).toEqual(["first task"]);
  });

  test("EOF ends the loop and empty lines are ignored", async () => {
    const prompts: string[] = [];
    const input = Readable.from(["a\n", "\n", "b\n"]);
    const turns = await runRepl({
      input,
      output: memoryStream(),
      runTurn: async (p) => {
        prompts.push(p);
      },
    });
    expect(turns).toBe(2);
    expect(prompts).toEqual(["a", "b"]);
  });

  test("/quit is also accepted", async () => {
    const input = Readable.from(["/quit\n"]);
    const turns = await runRepl({
      input,
      output: memoryStream(),
      runTurn: async () => {},
    });
    expect(turns).toBe(0);
  });
});

describe("SessionApp end-to-end", () => {
  test("new session persists user and assistant messages to disk", async () => {
    const { store } = await makeStore();
    const chat = scripted([textTurn("answer one")]);
    const registry = new ToolRegistry();
    registry.register(echoTool());
    const app = new SessionApp({
      config: config(),
      registry,
      store,
      policy: new PermissionPolicy({ rules: [], prompter: fixedPrompter("allow") }),
      cwd: "/project",
      chat,
    });

    const id = await app.start("sess-e2e-1");
    const result = await app.turn("do something");

    expect(result.finalText).toBe("answer one");
    const messages = await store.loadMessages(id);
    expect(messages).toHaveLength(2);
    expect(messages[0].info.role).toBe("user");
    expect(messages[1].info.role).toBe("assistant");

    const meta = await store.getMeta(id);
    expect(meta.messageCount).toBe(2);
  });

  test("tool calls are persisted as completed tool parts", async () => {
    const { store } = await makeStore();
    const chat = scripted([toolTurn("c1", "echo", { text: "hi" }), textTurn("done")]);
    const registry = new ToolRegistry();
    registry.register(echoTool());
    const app = new SessionApp({
      config: config(),
      registry,
      store,
      policy: new PermissionPolicy({ rules: [], prompter: fixedPrompter("allow") }),
      cwd: "/project",
      chat,
    });

    await app.start("sess-e2e-2");
    await app.turn("use echo");

    const messages = await store.loadMessages("sess-e2e-2");
    const assistant = messages[1];
    const toolPart = assistant.parts.find((p) => p.type === "tool");
    expect(toolPart).toMatchObject({
      type: "tool",
      name: "echo",
      state: "completed",
    });
  });

  test("resume restores history as wire context for the next turn", async () => {
    const { store } = await makeStore();
    const chat1 = scripted([textTurn("first answer")]);
    const registry = new ToolRegistry();
    registry.register(echoTool());
    const options = {
      config: config(),
      registry,
      store,
      policy: new PermissionPolicy({ rules: [], prompter: fixedPrompter("allow") }),
      cwd: "/project",
    };

    const first = new SessionApp({ ...options, chat: chat1 });
    await first.start("sess-resume");
    await first.turn("question one");

    // 新进程:新 app 实例 resume 同一会话
    const chat2 = scripted([textTurn("second answer")]);
    const resumed = new SessionApp({ ...options, chat: chat2 });
    await resumed.resume("sess-resume");
    await resumed.turn("question two");

    // 第二轮请求必须携带第一轮的 user/assistant 历史
    const firstRequestMessages = (chat2 as unknown as { calls: { messages: unknown[] }[] }).calls?.[0]?.messages;
    expect(firstRequestMessages?.length).toBeGreaterThanOrEqual(3);
    const roles = (firstRequestMessages ?? []).map((m) => (m as { role: string }).role);
    expect(roles).toContain("user");
    expect(roles).toContain("assistant");

    const messages = await store.loadMessages("sess-resume");
    expect(messages).toHaveLength(4);
  });

  test("resume of unknown session throws", async () => {
    const { store } = await makeStore();
    const app = new SessionApp({
      config: config(),
      registry: new ToolRegistry(),
      store,
      policy: new PermissionPolicy({ rules: [], prompter: fixedPrompter("deny") }),
      cwd: "/project",
    });
    await expect(app.resume("ghost")).rejects.toThrow(/session not found/);
  });
});

describe("messagesToWire", () => {
  test("rebuilds tool call and tool result pairs from persisted messages", async () => {
    const { store } = await makeStore();
    const chat = scripted([toolTurn("c9", "echo", { text: "x" }), textTurn("ok")]);
    const registry = new ToolRegistry();
    registry.register(echoTool());
    const app = new SessionApp({
      config: config(),
      registry,
      store,
      policy: new PermissionPolicy({ rules: [], prompter: fixedPrompter("allow") }),
      cwd: "/project",
      chat,
    });
    await app.start("sess-wire");
    await app.turn("go");

    const wire = messagesToWire(await store.loadMessages("sess-wire"));
    const assistantWithTools = wire.find((m) => m.role === "assistant" && m.tool_calls);
    expect(assistantWithTools?.tool_calls?.[0]).toMatchObject({
      id: "c9",
      function: { name: "echo" },
    });
    expect(wire.some((m) => m.role === "tool" && m.tool_call_id === "c9")).toBe(true);
  });
});
