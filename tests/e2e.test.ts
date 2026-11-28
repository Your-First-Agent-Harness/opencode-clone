import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runAgentLoop, type ChatFn } from "../src/agent";
import { fixedPrompter, PermissionPolicy } from "../src/permission";
import type { ChatChunk } from "../src/provider";
import { createBuiltinTools, ToolRegistry } from "../src/tool";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

function taskChat(): ChatFn {
  let turn = 0;
  return (async function* () {
    turn++;
    const chunks: ChatChunk[] = turn === 1
      ? [
          { type: "tool-call-delta", toolCallId: "edit-1", name: "edit", argumentsJson: JSON.stringify({ filePath: "README.md", oldString: "version=old", newString: "version=new" }) },
          { type: "done", finishReason: "tool-calls" },
        ]
      : [{ type: "text-delta", text: "updated README" }, { type: "done", finishReason: "stop" }];
    yield* chunks;
  }) as ChatFn;
}

describe("temporary repository end-to-end", () => {
  test("model-driven edit task updates a real git checkout and returns final text", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "harness-e2e-")); roots.push(root);
    await writeFile(path.join(root, "README.md"), "version=old\n");
    const registry = new ToolRegistry();
    for (const tool of createBuiltinTools()) registry.register(tool);
    const result = await runAgentLoop({
      provider: { baseUrl: "http://mock", apiKey: "", model: "e2e" },
      registry,
      policy: new PermissionPolicy({ rules: [], defaultDecision: "allow", prompter: fixedPrompter("allow") }),
      prompt: "update README",
      cwd: root,
      maxChars: 10_000,
      maxSteps: 3,
      chat: taskChat(),
    });
    expect(result.stopReason).toBe("finished");
    expect(result.finalText).toBe("updated README");
    expect(await readFile(path.join(root, "README.md"), "utf8")).toBe("version=new\n");
    expect(result.steps[0].toolCalls[0].result.ok).toBe(true);
  });
});
