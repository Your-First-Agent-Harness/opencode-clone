import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ConfigError, deepMerge, loadConfig, redactConfig } from "../src/config";

let dirs: string[] = [];

async function makeTempLayout(): Promise<{ home: string; cwd: string }> {
  const root = await mkdtemp(path.join(tmpdir(), "harness-ts-config-"));
  const home = path.join(root, "home");
  const cwd = path.join(root, "project");
  await mkdir(path.join(home, ".config", "harness-ts"), { recursive: true });
  await mkdir(cwd, { recursive: true });
  dirs.push(root);
  return { home, cwd };
}

afterEach(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs = [];
});

describe("loadConfig layering", () => {
  test("returns defaults when no config file exists", () => {
    const cfg = loadConfig({ cwd: "/nonexistent-cwd", home: "/nonexistent-home", env: {} });
    expect(cfg.agent.maxSteps).toBe(25);
    expect(cfg.toolOutput.maxChars).toBe(20_000);
    expect(cfg.provider.apiKey).toBe("");
    expect(cfg.permission.rules).toEqual([]);
    expect(cfg.profiles).toEqual({});
  });

  test("project file overrides defaults", async () => {
    const { home, cwd } = await makeTempLayout();
    await writeFile(
      path.join(cwd, "harness-ts.json"),
      JSON.stringify({ agent: { maxSteps: 9 }, toolOutput: { maxChars: 1234 } }),
    );
    const cfg = loadConfig({ cwd, home, env: {} });
    expect(cfg.agent.maxSteps).toBe(9);
    expect(cfg.toolOutput.maxChars).toBe(1234);
    // 未覆盖的字段保留默认
    expect(cfg.provider.model).toBe("local-model");
  });

  test("project file overrides global file for ordinary fields", async () => {
    const { home, cwd } = await makeTempLayout();
    await writeFile(
      path.join(home, ".config", "harness-ts", "config.json"),
      JSON.stringify({ provider: { model: "global-model" }, agent: { maxSteps: 5 } }),
    );
    await writeFile(
      path.join(cwd, "harness-ts.json"),
      JSON.stringify({ agent: { maxSteps: 7 } }),
    );
    const cfg = loadConfig({ cwd, home, env: {} });
    expect(cfg.provider.model).toBe("global-model");
    expect(cfg.agent.maxSteps).toBe(7);
  });

  test("env vars win over files", async () => {
    const { home, cwd } = await makeTempLayout();
    await writeFile(
      path.join(cwd, "harness-ts.json"),
      JSON.stringify({ provider: { model: "file-model", baseUrl: "https://file.test/v1" } }),
    );
    const cfg = loadConfig({
      cwd,
      home,
      env: {
        HARNESS_BASE_URL: "https://env.test/v1",
        HARNESS_API_KEY: "sk-env",
        HARNESS_MODEL: "env-model",
      },
    });
    expect(cfg.provider).toEqual({
      baseUrl: "https://env.test/v1",
      apiKey: "sk-env",
      model: "env-model",
    });
  });

  test("permission rules keep global-before-project order", async () => {
    const { home, cwd } = await makeTempLayout();
    await writeFile(
      path.join(home, ".config", "harness-ts", "config.json"),
      JSON.stringify({ permission: { rules: [{ tool: "bash", decision: "deny" }] } }),
    );
    await writeFile(
      path.join(cwd, "harness-ts.json"),
      JSON.stringify({ permission: { rules: [{ tool: "read", decision: "allow" }] } }),
    );
    const cfg = loadConfig({ cwd, home, env: {} });
    expect(cfg.permission.rules.map((r) => r.tool)).toEqual(["bash", "read"]);
  });

  test("broken JSON raises ConfigError carrying the file path", async () => {
    const { home, cwd } = await makeTempLayout();
    const broken = path.join(cwd, "harness-ts.json");
    await writeFile(broken, "{ not json");
    expect(() => loadConfig({ cwd, home, env: {} })).toThrow(ConfigError);
    expect(() => loadConfig({ cwd, home, env: {} })).toThrow(broken);
  });

  test("non-object top level is rejected", async () => {
    const { home, cwd } = await makeTempLayout();
    await writeFile(path.join(cwd, "harness-ts.json"), "[1,2,3]");
    expect(() => loadConfig({ cwd, home, env: {} })).toThrow(/JSON 对象/);
  });
});

describe("redactConfig", () => {
  test("never exposes the api key value", () => {
    const cfg = loadConfig({
      cwd: "/x",
      home: "/y",
      env: { HARNESS_API_KEY: "sk-secret-value" },
    });
    const redacted = redactConfig(cfg);
    expect(JSON.stringify(redacted)).not.toContain("sk-secret-value");
    expect(redacted.provider.apiKeyConfigured).toBe(true);
    expect(redacted.permission.ruleCount).toBe(0);
    expect(redacted.profiles).toEqual({});
  });
});

describe("deepMerge", () => {
  test("overrides arrays and primitives, skips undefined", () => {
    const base: Record<string, unknown> = { a: 1, nested: { x: 1, y: 2 }, list: [1] };
    const merged = deepMerge(base, {
      a: 2,
      nested: { y: 3, z: 4 },
      list: [9],
      extra: undefined,
    });
    expect(merged).toEqual({ a: 2, nested: { x: 1, y: 3, z: 4 }, list: [9] });
  });
});
