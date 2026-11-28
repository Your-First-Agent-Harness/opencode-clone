import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createAssistantMessage,
  createToolPart,
  createUserMessage,
  SessionCorruptionError,
  SessionStore,
  SessionStoreError,
  transitionToolPart,
} from "../src/session";

let roots: string[] = [];

async function makeStore(): Promise<{ store: SessionStore; root: string }> {
  const root = await mkdtemp(path.join(tmpdir(), "harness-ts-session-"));
  roots.push(root);
  return { store: new SessionStore(path.join(root, ".harness-ts", "sessions")), root };
}

afterEach(async () => {
  await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
  roots = [];
});

describe("session lifecycle", () => {
  test("create then resume via a fresh store instance reads identical messages", async () => {
    const { store, root } = await makeStore();
    const meta = await store.createSession({ id: "sess-1", cwd: "/project", model: "mock-model", now: 1000 });

    const userMessage = createUserMessage("hello", 1001);
    await store.appendMessage("sess-1", userMessage, 1001);
    const assistant = createAssistantMessage(
      { providerId: "p", modelId: "mock-model" },
      [
        { type: "text", text: "working" },
        transitionToolPart(
          transitionToolPart(createToolPart("c1", "bash", "{}"), "running"),
          "completed",
          { output: "ok" },
        ),
      ],
      1002,
    );
    await store.appendMessage("sess-1", assistant, 1002);

    // 模拟新进程:用同一根目录新建 store 实例
    const resumed = new SessionStore(path.join(root, ".harness-ts", "sessions"));
    const messages = await resumed.loadMessages("sess-1");
    expect(messages).toHaveLength(2);
    // 与原始引用对比,验证序列化 round-trip 不丢字段(重新生成会得到新 UUID)
    expect(messages[0]).toEqual(userMessage);
    expect(messages[1]).toEqual(assistant);

    const metaAgain = await resumed.getMeta("sess-1");
    expect(metaAgain.messageCount).toBe(2);
    expect(metaAgain.updatedAt).toBe(1002);
    expect(meta).toMatchObject({ cwd: "/project", model: "mock-model", messageCount: 0 });
  });

  test("messages are persisted as jsonl envelopes on disk", async () => {
    const { store, root } = await makeStore();
    await store.createSession({ id: "s2", cwd: "/p", model: "m" });
    await store.appendMessage("s2", createUserMessage("one"));
    await store.appendMessage("s2", createUserMessage("two"));

    const file = path.join(root, ".harness-ts", "sessions", "s2", "messages.jsonl");
    const lines = (await readFile(file, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const parsed = JSON.parse(line);
      expect(parsed.schemaVersion).toBe(1);
      expect(parsed.message.id).toBeTruthy();
    }
  });

  test("meta is written as pretty json next to the messages", async () => {
    const { store, root } = await makeStore();
    await store.createSession({ id: "s3", cwd: "/p", model: "m" });
    const metaRaw = await readFile(
      path.join(root, ".harness-ts", "sessions", "s3", "meta.json"),
      "utf8",
    );
    expect(JSON.parse(metaRaw)).toMatchObject({ id: "s3", messageCount: 0 });
    expect(metaRaw).toContain("\n"); // pretty printed
  });
});

describe("session listing and errors", () => {
  test("listSessions returns metas ordered by creation time", async () => {
    const { store } = await makeStore();
    await store.createSession({ id: "b", cwd: "/p", model: "m", now: 2000 });
    await store.createSession({ id: "a", cwd: "/p", model: "m", now: 1000 });
    const list = await store.listSessions();
    expect(list.map((s) => s.id)).toEqual(["a", "b"]);
  });

  test("listSessions on a missing root returns empty list", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "harness-ts-empty-"));
    roots.push(root);
    const store = new SessionStore(path.join(root, "nope"));
    expect(await store.listSessions()).toEqual([]);
  });

  test("unknown session throws SessionStoreError", async () => {
    const { store } = await makeStore();
    await expect(store.getMeta("ghost")).rejects.toBeInstanceOf(SessionStoreError);
    await expect(store.loadMessages("ghost")).rejects.toThrow(/session not found/);
  });

  test("corrupt jsonl line reports its line number", async () => {
    const { store, root } = await makeStore();
    await store.createSession({ id: "s4", cwd: "/p", model: "m" });
    await store.appendMessage("s4", createUserMessage("good"));
    const file = path.join(root, ".harness-ts", "sessions", "s4", "messages.jsonl");
    await Bun.write(file, `${await Bun.file(file).text()}{broken json\n`);

    await expect(store.loadMessages("s4")).rejects.toBeInstanceOf(SessionCorruptionError);
    await expect(store.loadMessages("s4")).rejects.toMatchObject({ lineNumber: 2 });
    await expect(store.loadMessages("s4")).rejects.toThrow(/corrupt message line/);
  });

  test("session directory contains only the two expected files", async () => {
    const { store, root } = await makeStore();
    await store.createSession({ id: "s5", cwd: "/p", model: "m" });
    const files = await readdir(path.join(root, ".harness-ts", "sessions", "s5"));
    expect(files.sort()).toEqual(["messages.jsonl", "meta.json"]);
  });
});
