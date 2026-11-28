import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { editTool } from "../src/tool/builtins";
import { ToolRegistry, type ToolContext } from "../src/tool";

let dirs: string[] = [];

async function makeCwd(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "harness-ts-edit-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs = [];
});

const ctx = (cwd: string): ToolContext => ({ cwd, maxChars: 20_000 });

describe("edit tool", () => {
  test("replaces a unique string and persists the file", async () => {
    const cwd = await makeCwd();
    const file = path.join(cwd, "code.txt");
    await writeFile(file, "function add(a, b) {\n  return a - b\n}\n");

    const result = await editTool.execute(
      { filePath: "code.txt", oldString: "return a - b", newString: "return a + b" },
      ctx(cwd),
    );

    expect(result.ok).toBe(true);
    expect(result.output).toContain("replaced 1 occurrence");
    expect(await readFile(file, "utf8")).toBe("function add(a, b) {\n  return a + b\n}\n");
  });

  test("supports multi-line oldString", async () => {
    const cwd = await makeCwd();
    await writeFile(path.join(cwd, "m.txt"), "line1\nline2\nline3\n");
    const result = await editTool.execute(
      { filePath: "m.txt", oldString: "line1\nline2", newString: "block" },
      ctx(cwd),
    );
    expect(result.ok).toBe(true);
    expect(await readFile(path.join(cwd, "m.txt"), "utf8")).toBe("block\nline3\n");
  });

  test("zero matches fails with a re-read hint", async () => {
    const cwd = await makeCwd();
    await writeFile(path.join(cwd, "a.txt"), "alpha");
    const result = await editTool.execute(
      { filePath: "a.txt", oldString: "beta", newString: "gamma" },
      ctx(cwd),
    );
    expect(result).toMatchObject({ ok: false });
    expect(result.error).toContain("oldString not found");
    expect(await readFile(path.join(cwd, "a.txt"), "utf8")).toBe("alpha");
  });

  test("multiple matches fail and leave the file untouched", async () => {
    const cwd = await makeCwd();
    const file = path.join(cwd, "dup.txt");
    await writeFile(file, "x\nx\n");
    const result = await editTool.execute(
      { filePath: "dup.txt", oldString: "x", newString: "y" },
      ctx(cwd),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("matches 2 places");
    expect(await readFile(file, "utf8")).toBe("x\nx\n");
  });

  test("identical old and new string is rejected", async () => {
    const cwd = await makeCwd();
    await writeFile(path.join(cwd, "a.txt"), "alpha");
    const result = await editTool.execute(
      { filePath: "a.txt", oldString: "alpha", newString: "alpha" },
      ctx(cwd),
    );
    expect(result.error).toContain("identical");
  });

  test("missing file is a structured failure", async () => {
    const cwd = await makeCwd();
    const result = await editTool.execute(
      { filePath: "ghost.txt", oldString: "a", newString: "b" },
      ctx(cwd),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("file not found");
  });

  test("works through the registry with parameter validation", async () => {
    const cwd = await makeCwd();
    await writeFile(path.join(cwd, "r.txt"), "hello world");
    const registry = new ToolRegistry();
    registry.register(editTool);
    const result = await registry.execute(
      "edit",
      { filePath: "r.txt", oldString: "world", newString: "there" },
      ctx(cwd),
    );
    expect(result.ok).toBe(true);
    expect(await readFile(path.join(cwd, "r.txt"), "utf8")).toBe("hello there");
  });
});
