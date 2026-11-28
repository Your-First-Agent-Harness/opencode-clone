import { describe, expect, test } from "bun:test";
import { parseArgs } from "../src/cli/parse-args";

describe("parse-args", () => {
  test("defaults to hello command", () => {
    const parsed = parseArgs([]);
    expect(parsed.command).toBe("hello");
    expect(parsed.positional).toEqual([]);
  });

  test("parses positional args and string flags", () => {
    const parsed = parseArgs(["run", "--task-file", "ISSUE.md", "--workdir", "/tmp/x"]);
    expect(parsed.command).toBe("run");
    expect(parsed.flags["task-file"]).toBe("ISSUE.md");
    expect(parsed.flags.workdir).toBe("/tmp/x");
  });

  test("parses boolean flags and inline --flag=value", () => {
    const parsed = parseArgs(["chat", "--verbose", "--model=x", "say pong"]);
    expect(parsed.flags.verbose).toBe(true);
    expect(parsed.flags.model).toBe("x");
    expect(parsed.positional).toEqual(["say pong"]);
  });

  test("value flag without a value throws", () => {
    expect(() => parseArgs(["run", "--task-file"])).toThrow(/requires a value/);
  });
});
