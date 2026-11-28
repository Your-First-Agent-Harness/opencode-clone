import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildSystemPrompt,
  collectEnvironment,
  type ChatFn,
  type PromptEnvironment,
} from "../src/agent";
import type { ChatChunk, WireChatMessage } from "../src/provider";
import { fixedPrompter, PermissionPolicy } from "../src/permission";
import { SessionApp, SessionStore } from "../src/session";
import { ToolRegistry } from "../src/tool";
import type { OpenAiToolSpec } from "../src/tool";
import type { HarnessConfig } from "../src/config";

const env: PromptEnvironment = {
  cwd: "/work/project",
  platform: "darwin",
  now: "2026-11-28T10:00:00.000Z",
  gitBranch: "feature/x",
};

const tools: OpenAiToolSpec[] = [
  {
    type: "function",
    function: {
      name: "bash",
      description: "run a shell command",
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "read",
      description: "read a file",
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    },
  },
];

describe("buildSystemPrompt", () => {
  test("includes environment facts and every tool name with description", () => {
    const prompt = buildSystemPrompt({ env, tools });

    expect(prompt).toContain("/work/project");
    expect(prompt).toContain("darwin");
    expect(prompt).toContain("2026-11-28T10:00:00.000Z");
    expect(prompt).toContain("feature/x");
    expect(prompt).toContain("- bash: run a shell command");
    expect(prompt).toContain("- read: read a file");
    expect(prompt).toContain("Available tools");
  });

  test("omits git line when branch is unavailable", () => {
    const prompt = buildSystemPrompt({ env: { ...env, gitBranch: undefined }, tools });
    expect(prompt).not.toContain("git branch");
  });

  test("has a conversational fallback when no tools are registered", () => {
    const prompt = buildSystemPrompt({ env, tools: [] });
    expect(prompt).toContain("no tools registered");
  });

  test("is deterministic for identical inputs", () => {
    expect(buildSystemPrompt({ env, tools })).toBe(buildSystemPrompt({ env, tools }));
  });
});

describe("collectEnvironment", () => {
  test("uses the injected git runner and fixed clock", async () => {
    const environment = await collectEnvironment("/somewhere", {
      now: new Date("2026-01-01T00:00:00Z"),
      gitRunner: async () => "main",
    });
    expect(environment).toMatchObject({
      cwd: "/somewhere",
      gitBranch: "main",
      now: "2026-01-01T00:00:00.000Z",
    });
  });

  test("a failing git runner yields no branch instead of throwing", async () => {
    const environment = await collectEnvironment("/somewhere", {
      gitRunner: async () => undefined,
    });
    expect(environment.gitBranch).toBeUndefined();
    expect(environment.cwd).toBe("/somewhere");
    expect(typeof environment.platform).toBe("string");
  });
});

describe("SessionApp system prompt integration", () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
    roots.length = 0;
  });

  test("the first provider request carries a system prompt naming the tools", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "harness-ts-prompt-"));
    roots.push(root);
    const store = new SessionStore(path.join(root, "sessions"));
    const seen: WireChatMessage[][] = [];
    const chat = (async function* (_p: unknown, messages: WireChatMessage[]) {
      seen.push([...messages]);
      const chunks: ChatChunk[] = [
        { type: "text-delta", text: "ok" },
        { type: "done", finishReason: "stop" },
      ];
      for (const chunk of chunks) yield chunk;
    }) as unknown as ChatFn;

    const config: HarnessConfig = {
      provider: { baseUrl: "https://mock.test/v1", apiKey: "sk", model: "m" },
      agent: { maxSteps: 3 },
      toolOutput: { maxChars: 1000 },
      compaction: { enabled: false, maxMessages: 99, keepRecent: 4 },
      retry: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 1 },
      profiles: {},
      permission: { rules: [] },
    };
    const app = new SessionApp({
      config,
      registry: new ToolRegistry(),
      store,
      policy: new PermissionPolicy({ rules: [], prompter: fixedPrompter("allow") }),
      cwd: root,
      chat,
    });
    await app.start("prompt-sess");
    await app.turn("hello");

    const first = seen[0];
    expect(first[0].role).toBe("system");
    expect(String(first[0].content)).toContain("harness-ts");
    expect(String(first[0].content)).toContain(root);
  });
});
