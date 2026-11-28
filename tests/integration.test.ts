import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { SessionApp, SessionStore } from "../src/session";
import { createBuiltinTools, ToolRegistry } from "../src/tool";
import { PermissionPolicy } from "../src/permission";
import type { HarnessConfig } from "../src/config";
import type { AgentEvent, ChatFn } from "../src/agent";
import type { ChatChunk } from "../src/provider";

let roots: string[] = [];

async function makeProject(): Promise<{ cwd: string; store: SessionStore }> {
  const cwd = await mkdtemp(path.join(tmpdir(), "harness-ts-e2e-"));
  roots.push(cwd);
  return { cwd, store: new SessionStore(path.join(cwd, ".harness-ts", "sessions")) };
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

/** 每次请求消费下一回合的脚本化模型,并记录每次请求的消息数 */
function scriptedModel(turns: ChatChunk[][]): ChatFn & { calls: number[] } {
  let index = 0;
  const calls: number[] = [];
  const fn = (async function* (_p: unknown, messages: unknown[]) {
    calls.push(messages.length);
    const turn = turns[Math.min(index, turns.length - 1)];
    index++;
    for (const chunk of turn) yield chunk;
  }) as unknown as ChatFn;
  return Object.assign(fn, { calls });
}

function config(): HarnessConfig {
  return {
    provider: { baseUrl: "https://mock.test/v1", apiKey: "sk", model: "mock-model" },
    agent: { maxSteps: 8 },
    toolOutput: { maxChars: 20_000 },
    compaction: { enabled: false, maxMessages: 999, keepRecent: 8 },
    retry: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 1 },
    profiles: {},
    permission: { rules: [] },
  };
}

function registry(): ToolRegistry {
  const r = new ToolRegistry();
  for (const tool of createBuiltinTools()) r.register(tool);
  return r;
}

describe("integration: full repair task", () => {
  test("model reads, edits and verifies a file; everything is persisted", async () => {
    const { cwd, store } = await makeProject();
    await writeFile(path.join(cwd, "math.txt"), "result = a - b\n");

    const events: AgentEvent[] = [];
    const chat = scriptedModel([
      toolTurn("c1", "read", { filePath: "math.txt" }),
      toolTurn("c2", "edit", {
        filePath: "math.txt",
        oldString: "a - b",
        newString: "a + b",
      }),
      toolTurn("c3", "bash", { command: "grep '+' math.txt" }),
      textTurn("the bug is fixed"),
    ]);

    const app = new SessionApp({
      config: config(),
      registry: registry(),
      store,
      policy: new PermissionPolicy({ rules: [], prompter: async () => "allow" }),
      cwd,
      onEvent: (e) => events.push(e),
      chat,
    });

    await app.start("e2e-repair");
    const result = await app.turn("fix the median bug");

    // 主循环正常结束且跑了 3 个工具回合
    expect(result.stopReason).toBe("finished");
    expect(result.steps).toHaveLength(3);

    // 真实文件被修改
    expect(await readFile(path.join(cwd, "math.txt"), "utf8")).toBe("result = a + b\n");

    // 事件流:每个工具都有 start/end 配对
    const starts = events.filter((e) => e.type === "tool-start");
    const ends = events.filter((e) => e.type === "tool-end");
    expect(starts).toHaveLength(3);
    expect(ends).toHaveLength(3);

    // 会话持久化:user + assistant 两条消息,工具 Part 全部 completed
    const messages = await store.loadMessages("e2e-repair");
    expect(messages).toHaveLength(2);
    const toolParts = messages[1].parts.filter((p) => p.type === "tool");
    expect(toolParts).toHaveLength(3);
    expect(toolParts.every((p) => p.type === "tool" && p.state === "completed")).toBe(true);

    const meta = await store.getMeta("e2e-repair");
    expect(meta.messageCount).toBe(2);
  });
});

describe("integration: permission denial feedback loop", () => {
  test("denied bash command is not executed and the refusal is fed back to the model", async () => {
    const { cwd, store } = await makeProject();
    await writeFile(path.join(cwd, "keep.txt"), "important");

    const chat = scriptedModel([
      toolTurn("d1", "bash", { command: "rm keep.txt" }),
      textTurn("understood, I will not delete files"),
    ]);

    const app = new SessionApp({
      config: config(),
      registry: registry(),
      store,
      policy: new PermissionPolicy({
        rules: [{ tool: "bash", decision: "deny", pattern: "rm *" }],
        defaultDecision: "allow",
      }),
      cwd,
      chat,
    });

    await app.start("e2e-deny");
    const result = await app.turn("clean up");

    expect(result.stopReason).toBe("finished");
    // 文件未被删除
    expect(await readFile(path.join(cwd, "keep.txt"), "utf8")).toBe("important");
    // 落盘的工具 Part 记录为 error 且带拒绝原因
    const messages = await store.loadMessages("e2e-deny");
    const toolPart = messages[1].parts.find((p) => p.type === "tool");
    expect(toolPart).toMatchObject({ type: "tool", state: "error" });
    expect(toolPart?.type === "tool" && toolPart.error).toContain("permission denied");
  });
});

describe("integration: tool error self-recovery", () => {
  test("a failed edit is fed back and the model recovers with read then a final answer", async () => {
    const { cwd, store } = await makeProject();
    await writeFile(path.join(cwd, "note.txt"), "actual content\n");

    const chat = scriptedModel([
      // oldString 不存在 → 工具失败
      toolTurn("e1", "edit", { filePath: "note.txt", oldString: "nonexistent", newString: "x" }),
      // 模型收到错误后重新读文件
      toolTurn("e2", "read", { filePath: "note.txt" }),
      textTurn("now I know the real content"),
    ]);

    const app = new SessionApp({
      config: config(),
      registry: registry(),
      store,
      policy: new PermissionPolicy({ rules: [], prompter: async () => "allow" }),
      cwd,
      chat,
    });

    await app.start("e2e-recover");
    const result = await app.turn("edit the note");

    expect(result.stopReason).toBe("finished");
    expect(result.steps).toHaveLength(2);
    expect(result.steps[0].toolCalls[0].result.ok).toBe(false);
    expect(result.steps[1].toolCalls[0].result.ok).toBe(true);
    // 文件未被错误修改
    expect(await readFile(path.join(cwd, "note.txt"), "utf8")).toBe("actual content\n");
  });
});

describe("integration: resume after process restart", () => {
  test("a second SessionApp resumes the session and keeps full context", async () => {
    const { cwd, store } = await makeProject();
    await writeFile(path.join(cwd, "f.txt"), "v1\n");

    const shared = {
      config: config(),
      registry: registry(),
      store,
      policy: new PermissionPolicy({ rules: [], prompter: async () => "allow" }),
      cwd,
    };

    const first = new SessionApp({
      ...shared,
      chat: scriptedModel([toolTurn("r1", "read", { filePath: "f.txt" }), textTurn("read done")]),
    });
    await first.start("e2e-resume");
    await first.turn("read the file");

    // 模拟新进程:重建 app 并 resume
    const secondChat = scriptedModel([textTurn("second turn answer")]);
    const second = new SessionApp({ ...shared, chat: secondChat });
    await second.resume("e2e-resume");
    const result = await second.turn("continue");

    expect(result.finalText).toBe("second turn answer");
    // 磁盘上累计 4 条消息(两轮 user+assistant)
    const messages = await store.loadMessages("e2e-resume");
    expect(messages).toHaveLength(4);
    // 第二轮请求携带了第一轮历史(initialMessages 存在,故消息数 > 仅本轮 user)
    expect(secondChat.calls).toHaveLength(1);
    expect(secondChat.calls[0]).toBeGreaterThan(1);
  });
});
