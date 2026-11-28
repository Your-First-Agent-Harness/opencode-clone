import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { bashTool, createBuiltinTools, readTool } from "../src/tool/builtins";
import { ToolRegistry, type ToolContext } from "../src/tool";

let dirs: string[] = [];

async function makeCwd(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "harness-ts-tools-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs = [];
});

function ctx(cwd: string, maxChars = 20_000): ToolContext {
  return { cwd, maxChars };
}

describe("read tool", () => {
  test("reads a file by relative path", async () => {
    const cwd = await makeCwd();
    await writeFile(path.join(cwd, "note.txt"), "hello world");
    const result = await readTool.execute({ filePath: "note.txt" }, ctx(cwd));
    expect(result).toEqual({ ok: true, output: "hello world" });
  });

  test("reads nested relative paths", async () => {
    const cwd = await makeCwd();
    await mkdir(path.join(cwd, "sub"), { recursive: true });
    await writeFile(path.join(cwd, "sub", "a.md"), "# title");
    const result = await readTool.execute({ filePath: "sub/a.md" }, ctx(cwd));
    expect(result.ok).toBe(true);
    expect(result.output).toContain("# title");
  });

  test("missing file returns structured failure", async () => {
    const cwd = await makeCwd();
    const result = await readTool.execute({ filePath: "ghost.txt" }, ctx(cwd));
    expect(result.ok).toBe(false);
    expect(result.error).toContain("file not found");
  });

  test("directory path is rejected with a clear error", async () => {
    const cwd = await makeCwd();
    await mkdir(path.join(cwd, "adir"));
    const result = await readTool.execute({ filePath: "adir" }, ctx(cwd));
    expect(result.ok).toBe(false);
    expect(result.error).toContain("directory");
  });
});

describe("bash tool", () => {
  test("runs a command and captures stdout with exit code", async () => {
    const cwd = await makeCwd();
    const result = await bashTool.execute({ command: "echo hello" }, ctx(cwd));
    expect(result.ok).toBe(true);
    expect(result.output).toContain("[stdout]");
    expect(result.output).toContain("hello");
    expect(result.output).toContain("exit code: 0");
  });

  test("runs inside the given cwd", async () => {
    const cwd = await makeCwd();
    const result = await bashTool.execute({ command: "pwd" }, ctx(cwd));
    expect(result.output).toContain(cwd);
  });

  test("non-zero exit is a failed result but keeps the output", async () => {
    const cwd = await makeCwd();
    const result = await bashTool.execute(
      { command: "echo before-fail && exit 7" },
      ctx(cwd),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("exited with code 7");
    expect(result.output).toContain("before-fail");
  });

  test("captures stderr separately", async () => {
    const cwd = await makeCwd();
    const result = await bashTool.execute(
      { command: "echo to-err 1>&2; exit 1" },
      ctx(cwd),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("[stderr]");
    expect(result.output).toContain("to-err");
  });

  test("timeout kills the process and reports the limit", async () => {
    const cwd = await makeCwd();
    const started = Date.now();
    const result = await bashTool.execute(
      { command: "sleep 10", timeoutMs: 200 },
      ctx(cwd),
    );
    const elapsed = Date.now() - started;
    expect(result.ok).toBe(false);
    expect(result.error).toContain("timed out after 200ms");
    expect(elapsed).toBeLessThan(2000);
  });

  test("clamps absurd timeout values into the allowed range", async () => {
    const cwd = await makeCwd();
    const result = await bashTool.execute({ command: "true", timeoutMs: 9_999_999 }, ctx(cwd));
    expect(result.ok).toBe(true);
  });
});

describe("builtin tools through the registry", () => {
  test("both tools register and the registry truncates long output", async () => {
    const cwd = await makeCwd();
    const registry = new ToolRegistry();
    for (const tool of createBuiltinTools()) registry.register(tool);
    expect(registry.list().map((t) => t.name)).toEqual(["read", "bash", "edit"]);

    const result = await registry.execute(
      "bash",
      { command: "printf 'x%.0s' {1..300}" },
      { cwd, maxChars: 50 },
    );
    expect(result.ok).toBe(true);
    expect(result.output).toContain("[truncated");
    expect(result.output.length).toBeLessThan(300);
  });
});
