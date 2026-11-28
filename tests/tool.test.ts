import { describe, expect, test } from "bun:test";
import {
  toOpenAiTool,
  ToolRegistry,
  ToolRegistryError,
  truncateOutput,
  type ToolContext,
  type ToolDefinition,
} from "../src/tool";

const ctx: ToolContext = { cwd: "/tmp/project", maxChars: 100 };

const echoTool: ToolDefinition = {
  name: "echo",
  description: "echoes the given text",
  parameters: {
    text: { type: "string", description: "text to echo" },
    loud: { type: "boolean", required: false },
  },
  async execute(input) {
    const text = String(input.text);
    return { ok: true, output: input.loud ? text.toUpperCase() : text };
  },
};

const failingTool: ToolDefinition = {
  name: "boom",
  description: "always fails",
  parameters: { mode: { type: "string", enum: ["soft", "hard"] } },
  async execute() {
    throw new Error("exploded");
  },
};

function registryWith(...tools: ToolDefinition[]): ToolRegistry {
  const registry = new ToolRegistry();
  for (const tool of tools) registry.register(tool);
  return registry;
}

describe("registry bookkeeping", () => {
  test("register / has / get / list", () => {
    const registry = registryWith(echoTool);
    expect(registry.has("echo")).toBe(true);
    expect(registry.has("nope")).toBe(false);
    expect(registry.get("echo").name).toBe("echo");
    expect(registry.list()).toHaveLength(1);
  });

  test("duplicate registration is rejected", () => {
    const registry = registryWith(echoTool);
    expect(() => registry.register(echoTool)).toThrow(ToolRegistryError);
    expect(() => registry.register(echoTool)).toThrow(/already registered/);
  });

  test("get on unknown tool throws", () => {
    expect(() => new ToolRegistry().get("ghost")).toThrow(/unknown tool/);
  });
});

describe("toOpenAiTool schema", () => {
  test("maps params to JSON Schema with required list and enum", () => {
    const spec = toOpenAiTool(echoTool);
    expect(spec.type).toBe("function");
    expect(spec.function.name).toBe("echo");
    expect(spec.function.parameters).toEqual({
      type: "object",
      properties: {
        text: { type: "string", description: "text to echo" },
        loud: { type: "boolean" },
      },
      required: ["text"],
      additionalProperties: false,
    });

    const withEnum = toOpenAiTool(failingTool);
    expect(withEnum.function.parameters.properties.mode).toEqual({
      type: "string",
      enum: ["soft", "hard"],
    });
  });

  test("registry.definitions returns specs for every tool", () => {
    const specs = registryWith(echoTool, failingTool).definitions();
    expect(specs.map((s) => s.function.name)).toEqual(["echo", "boom"]);
  });
});

describe("execute happy path", () => {
  test("runs the tool and passes validated input", async () => {
    const result = await registryWith(echoTool).execute("echo", { text: "hi", loud: true }, ctx);
    expect(result).toEqual({ ok: true, output: "HI" });
  });

  test("optional params may be omitted", async () => {
    const result = await registryWith(echoTool).execute("echo", { text: "hi" }, ctx);
    expect(result.ok).toBe(true);
    expect(result.output).toBe("hi");
  });

  test("truncates oversized output", async () => {
    const longTool: ToolDefinition = {
      name: "long",
      description: "emits long text",
      parameters: {},
      async execute() {
        return { ok: true, output: "x".repeat(150) };
      },
    };
    const result = await registryWith(longTool).execute("long", {}, ctx);
    expect(result.output).toHaveLength(100 + "\n...[truncated 50 chars]".length);
    expect(result.output).toContain("[truncated 50 chars]");
    expect(truncateOutput("abc", 10)).toBe("abc");
  });
});

describe("execute error containment", () => {
  test("unknown tool returns ok:false instead of throwing", async () => {
    const result = await new ToolRegistry().execute("ghost", {}, ctx);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("unknown tool");
  });

  test("non-object arguments are rejected", async () => {
    const result = await registryWith(echoTool).execute("echo", ["not", "object"], ctx);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("JSON object");
  });

  test("missing required parameter", async () => {
    const result = await registryWith(echoTool).execute("echo", {}, ctx);
    expect(result).toMatchObject({ ok: false });
    expect(result.error).toContain("missing required parameter: text");
  });

  test("wrong type and enum violations", async () => {
    const registry = registryWith(echoTool, failingTool);
    const badType = await registry.execute("echo", { text: 42 }, ctx);
    expect(badType.error).toContain("expects string");

    const badEnum = await registry.execute("boom", { mode: "sideways" }, ctx);
    expect(badEnum.ok).toBe(false);
    expect(badEnum.error).toContain("one of soft, hard");
  });

  test("unknown parameters are rejected", async () => {
    const result = await registryWith(echoTool).execute(
      "echo",
      { text: "hi", extra: 1 },
      ctx,
    );
    expect(result.error).toContain("unknown parameter(s): extra");
  });

  test("thrown tool error is captured as a failed result", async () => {
    const result = await registryWith(failingTool).execute("boom", { mode: "soft" }, ctx);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("tool boom threw: exploded");
  });
});
