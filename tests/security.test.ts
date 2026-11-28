import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveSecureWithin, resolveWithin } from "../src/tool/paths";
import { readTool } from "../src/tool/builtins/read";
import { editTool } from "../src/tool/builtins/edit";
import { PermissionPolicy } from "../src/permission";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "harness-security-"));
  roots.push(root);
  await mkdir(path.join(root, "sub"));
  await writeFile(path.join(root, "sub", "file.txt"), "safe");
  return root;
}

describe("path boundary", () => {
  test("rejects lexical traversal and absolute paths", () => {
    expect(() => resolveWithin("/tmp/project", "../secret")).toThrow(/outside/);
    expect(() => resolveWithin("/tmp/project", "/etc/passwd")).toThrow(/outside/);
  });

  test("rejects symlink escape for read and edit", async () => {
    const root = await project();
    const outside = await mkdtemp(path.join(tmpdir(), "harness-outside-"));
    roots.push(outside);
    await writeFile(path.join(outside, "secret.txt"), "secret");
    await symlink(outside, path.join(root, "link"));
    await expect(resolveSecureWithin(root, "link/secret.txt")).rejects.toThrow(/symbolic link/);
    const ctx = { cwd: root, maxChars: 1000 };
    expect((await readTool.execute({ filePath: "link/secret.txt" }, ctx)).ok).toBe(false);
    expect((await editTool.execute({ filePath: "link/secret.txt", oldString: "secret", newString: "pwned" }, ctx)).ok).toBe(false);
  });
});

describe("permission boundaries", () => {
  test("deny rules cannot be bypassed by a different relative spelling", async () => {
    const root = await project();
    const policy = new PermissionPolicy({ rules: [{ tool: "edit", decision: "deny", pattern: "sub/**" }] });
    expect(await policy.decide({ tool: "edit", input: { filePath: "sub/./file.txt" } }, { cwd: root })).toBe("deny");
    expect(await policy.decide({ tool: "edit", input: { filePath: "sub/../sub/file.txt" } }, { cwd: root })).toBe("deny");
  });
});
