import { describe, expect, test } from "bun:test";
import { globMatch, PermissionPolicy, describeRequest, fixedPrompter } from "../src/permission";
import type { PermissionRule } from "../src/config";

const ctx = { cwd: "/project" };

describe("glob matching", () => {
  test("star stays within a path segment", () => {
    expect(globMatch("*.txt", "note.txt")).toBe(true);
    expect(globMatch("*.txt", "sub/note.txt")).toBe(false);
  });

  test("double star crosses directories", () => {
    expect(globMatch("**/secret/**", "a/secret/b/file")).toBe(true);
    expect(globMatch("**/secret/**", "secret/file")).toBe(true);
    expect(globMatch("**/secret/**", "public/file")).toBe(false);
  });

  test("question mark matches one character", () => {
    expect(globMatch("file?.txt", "file1.txt")).toBe(true);
    expect(globMatch("file?.txt", "file12.txt")).toBe(false);
  });

  test("regex metacharacters are treated literally", () => {
    expect(globMatch("a+b.txt", "a+b.txt")).toBe(true);
    expect(globMatch("a+b.txt", "axb.txt")).toBe(false);
  });
});

describe("PermissionPolicy tool and pattern matching", () => {
  test("plain tool rule matches every call of that tool", async () => {
    const policy = new PermissionPolicy({
      rules: [{ tool: "bash", decision: "deny" }],
    });
    expect(await policy.decide({ tool: "bash", input: { command: "ls" } }, ctx)).toBe("deny");
    expect(policy.matchingRule({ tool: "read", input: {} }, ctx)).toBeUndefined();
  });

  test("wildcard tool rule with pattern", async () => {
    const policy = new PermissionPolicy({
      rules: [{ tool: "*", decision: "deny", pattern: "**/etc/**" }],
    });
    const verdict = await policy.decide(
      { tool: "read", input: { filePath: "/etc/passwd" } },
      { cwd: "/project" },
    );
    expect(verdict).toBe("deny");
  });

  test("bash pattern matches the command string via glob", async () => {
    const policy = new PermissionPolicy({
      rules: [{ tool: "bash", decision: "deny", pattern: "rm *" }],
      defaultDecision: "allow",
    });
    expect(await policy.decide({ tool: "bash", input: { command: "rm -rf /" } }, ctx)).toBe("deny");
    expect(await policy.decide({ tool: "bash", input: { command: "ls -la" } }, ctx)).toBe("allow");
  });

  test("file pattern is resolved against cwd", async () => {
    const policy = new PermissionPolicy({
      rules: [{ tool: "edit", decision: "deny", pattern: "secrets/**" }],
      defaultDecision: "allow",
    });
    expect(
      await policy.decide({ tool: "edit", input: { filePath: "secrets/key.txt" } }, ctx),
    ).toBe("deny");
    expect(
      await policy.decide({ tool: "edit", input: { filePath: "src/main.ts" } }, ctx),
    ).toBe("allow");
  });

  test("first matching rule wins, so specific rules come first", async () => {
    const rules: PermissionRule[] = [
      { tool: "bash", decision: "allow", pattern: "git *" },
      { tool: "bash", decision: "deny" },
    ];
    const policy = new PermissionPolicy({ rules });
    expect(await policy.decide({ tool: "bash", input: { command: "git status" } }, ctx)).toBe("allow");
    expect(await policy.decide({ tool: "bash", input: { command: "rm x" } }, ctx)).toBe("deny");
  });

  test("pattern rule does not match tools without the expected input field", async () => {
    const policy = new PermissionPolicy({
      rules: [{ tool: "read", decision: "deny", pattern: "**" }],
      defaultDecision: "allow",
    });
    expect(await policy.decide({ tool: "read", input: {} }, ctx)).toBe("allow");
  });
});

describe("default decisions and ask", () => {
  test("default allow and deny do not invoke a prompter", async () => {
    const allow = new PermissionPolicy({ rules: [], defaultDecision: "allow" });
    expect(await allow.decide({ tool: "bash", input: {} }, ctx)).toBe("allow");

    const deny = new PermissionPolicy({ rules: [], defaultDecision: "deny" });
    expect(await deny.decide({ tool: "bash", input: {} }, ctx)).toBe("deny");
  });

  test("ask rule resolves through the prompter", async () => {
    const policy = new PermissionPolicy({
      rules: [{ tool: "bash", decision: "ask" }],
      prompter: fixedPrompter("allow"),
    });
    expect(await policy.decide({ tool: "bash", input: { command: "ls" } }, ctx)).toBe("allow");
  });

  test("default ask without a prompter fails closed to deny", async () => {
    const policy = new PermissionPolicy({ rules: [] });
    expect(await policy.decide({ tool: "bash", input: {} }, ctx)).toBe("deny");
  });

  test("prompter can deny after ask", async () => {
    let prompted = 0;
    const policy = new PermissionPolicy({
      rules: [],
      prompter: async () => {
        prompted++;
        return "deny";
      },
    });
    expect(await policy.decide({ tool: "edit", input: { filePath: "a.ts" } }, ctx)).toBe("deny");
    expect(prompted).toBe(1);
  });
});

describe("describeRequest", () => {
  test("summarizes bash, file and generic tools", () => {
    expect(describeRequest({ tool: "bash", input: { command: "ls" } })).toContain("ls");
    expect(describeRequest({ tool: "edit", input: { filePath: "a.ts" } })).toContain("a.ts");
    expect(describeRequest({ tool: "todo", input: {} })).toContain("todo");
  });
});
