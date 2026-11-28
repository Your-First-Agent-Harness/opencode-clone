import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createUserMessage, SessionStore } from "../src/session";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

test("forkSession copies history into an independent session", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "harness-fork-")); roots.push(root);
  const store = new SessionStore(path.join(root, "sessions"));
  await store.createSession({ id: "source", cwd: "/p", model: "m", now: 100 });
  await store.appendMessage("source", createUserMessage("hello", 101), 101);
  const fork = await store.forkSession("source", { id: "branch", now: 200 });
  expect(fork).toMatchObject({ id: "branch", messageCount: 1, createdAt: 200 });
  expect(await store.loadMessages("branch")).toEqual(await store.loadMessages("source"));
  await store.appendMessage("branch", createUserMessage("only branch", 201), 201);
  expect(await store.loadMessages("source")).toHaveLength(1);
  expect(await store.loadMessages("branch")).toHaveLength(2);
});

test("cleanupTempFiles removes only stale temporary artifacts", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "harness-cleanup-")); roots.push(root);
  const store = new SessionStore(path.join(root, "sessions"));
  await store.createSession({ id: "s", cwd: "/p", model: "m" });
  const dir = path.join(root, "sessions", "s");
  await writeFile(path.join(dir, ".meta.json.123.tmp"), "partial");
  await writeFile(path.join(dir, "keep.txt"), "keep");
  expect(await store.cleanupTempFiles("s")).toBe(1);
  expect(await readdir(dir)).toEqual(expect.arrayContaining(["meta.json", "messages.jsonl", "keep.txt"]));
  expect(await readFile(path.join(dir, "keep.txt"), "utf8")).toBe("keep");
});
