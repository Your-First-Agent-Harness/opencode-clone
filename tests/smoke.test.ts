import { describe, expect, test } from "bun:test";
import { parseArgs } from "../src/cli/parse-args";
import { loadProviderConfig } from "../src/provider/types";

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

  test("parses boolean flags", () => {
    const parsed = parseArgs(["chat", "--verbose", "say pong"]);
    expect(parsed.flags.verbose).toBe(true);
    expect(parsed.positional).toEqual(["say pong"]);
  });
});

describe("loadProviderConfig", () => {
  test("reads HARNESS_* env with local fallback", () => {
    const cfg = loadProviderConfig({
      HARNESS_BASE_URL: "https://example.test/v1",
      HARNESS_API_KEY: "sk-test",
      HARNESS_MODEL: "test-model",
    });
    expect(cfg).toEqual({
      baseUrl: "https://example.test/v1",
      apiKey: "sk-test",
      model: "test-model",
    });
  });

  test("falls back when env is empty", () => {
    const cfg = loadProviderConfig({});
    expect(cfg.apiKey).toBe("");
    expect(cfg.baseUrl).toContain("localhost");
  });
});
