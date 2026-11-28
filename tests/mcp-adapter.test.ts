import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { runAgentLoop, type ChatFn } from "../src/agent";
import type { ChatChunk } from "../src/provider";
import {
  McpClient,
  mcpToolToDefinition,
  registerMcpTools,
  StdioTransport,
  type McpCallResult,
  type McpToolInfo,
} from "../src/mcp";
import { ToolRegistry, ToolRegistryError } from "../src/tool";

/** 可控的假 MCP client,实现 McpClient 的公开方法子集 */
class FakeMcpClient {
  readonly calls: { name: string; args: unknown }[] = [];
  constructor(private readonly tools: McpToolInfo[]) {}
  async initialize() {
    return { name: "fake", version: "1" };
  }
  async listTools() {
    return this.tools;
  }
  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    this.calls.push({ name, args });
    if (name === "fail") {
      return { content: [{ type: "text", text: "boom" }], isError: true };
    }
    return { content: [{ type: "text", text: `got:${JSON.stringify(args)}` }] };
  }
  async close() {}
}

const echoInfo: McpToolInfo = {
  name: "mcp_echo",
  description: "echo via mcp",
  inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
};

describe("mcpToolToDefinition", () => {
  test("registers as passthrough and forwards arguments untouched", async () => {
    const client = new FakeMcpClient([echoInfo]);
    const definition = mcpToolToDefinition(client as unknown as McpClient, echoInfo);

    expect(definition.passthrough).toBe(true);
    expect(definition.parameters).toEqual({});

    const registry = new ToolRegistry();
    registry.register(definition);
    // 透传:任意字段都不被本地校验拒绝
    const result = await registry.execute(
      "mcp_echo",
      { text: "hi", extra: 123 },
      { cwd: "/tmp", maxChars: 1000 },
    );
    expect(result.ok).toBe(true);
    expect(result.output).toContain('"text":"hi"');
    expect(client.calls[0].args).toEqual({ text: "hi", extra: 123 });
  });

  test("isError result maps to a failed ToolResult", async () => {
    const client = new FakeMcpClient([{ name: "fail", inputSchema: { type: "object" } }]);
    const registry = new ToolRegistry();
    registry.register(mcpToolToDefinition(client as unknown as McpClient, {
      name: "fail",
      inputSchema: { type: "object" },
    }));
    const result = await registry.execute("fail", {}, { cwd: "/tmp", maxChars: 1000 });
    expect(result.ok).toBe(false);
    expect(result.output).toBe("boom");
    expect(result.error).toContain("returned an error");
  });
});

describe("registerMcpTools", () => {
  test("registers every advertised tool and reports the count", async () => {
    const client = new FakeMcpClient([
      echoInfo,
      { name: "mcp_second", inputSchema: { type: "object" } },
    ]);
    const registry = new ToolRegistry();
    const count = await registerMcpTools(registry, client as unknown as McpClient);
    expect(count).toBe(2);
    expect(registry.list().map((t) => t.name).sort()).toEqual(["mcp_echo", "mcp_second"]);
  });

  test("duplicate tool names still raise the registry uniqueness error", async () => {
    const client = new FakeMcpClient([echoInfo]);
    const registry = new ToolRegistry();
    await registerMcpTools(registry, client as unknown as McpClient);
    await expect(
      registerMcpTools(registry, client as unknown as McpClient),
    ).rejects.toBeInstanceOf(ToolRegistryError);
  });
});

describe("agent loop with MCP tools", () => {
  test("model tool call reaches the MCP client and the result is fed back", async () => {
    const client = new FakeMcpClient([echoInfo]);
    const registry = new ToolRegistry();
    await registerMcpTools(registry, client as unknown as McpClient);

    const turn: ChatChunk[] = [
      {
        type: "tool-call-delta",
        toolCallId: "m1",
        name: "mcp_echo",
        argumentsJson: JSON.stringify({ text: "loop" }),
      },
      { type: "done", finishReason: "tool-calls" },
    ];
    const finalTurn: ChatChunk[] = [
      { type: "text-delta", text: "mcp done" },
      { type: "done", finishReason: "stop" },
    ];
    let index = 0;
    const chat = (async function* () {
      const chunks = index++ === 0 ? turn : finalTurn;
      for (const chunk of chunks) yield chunk;
    }) as unknown as ChatFn;

    const result = await runAgentLoop({
      provider: { baseUrl: "https://mock.test/v1", apiKey: "sk", model: "m" },
      registry,
      prompt: "use mcp",
      cwd: "/tmp",
      maxChars: 1000,
      maxSteps: 4,
      chat,
    });

    expect(result.stopReason).toBe("finished");
    expect(client.calls[0]).toEqual({ name: "mcp_echo", args: { text: "loop" } });
    // MCP 工具描述也进入了模型请求的 tools 字段
    expect(registry.definitions()[0].function.name).toBe("mcp_echo");
  });
});

describe("real subprocess MCP server through the registry", () => {
  const fixture = path.join(import.meta.dir, "fixtures", "mock-mcp-server.ts");
  let transport: StdioTransport | undefined;

  afterEach(async () => {
    await transport?.close();
  });

  test("spawn, handshake, register and call the echo tool end-to-end", async () => {
    transport = new StdioTransport({ command: "bun", args: ["run", fixture], timeoutMs: 8000 });
    await transport.start();
    const client = new McpClient(transport);
    await client.initialize();

    const registry = new ToolRegistry();
    const count = await registerMcpTools(registry, client);
    expect(count).toBe(1);

    const result = await registry.execute(
      "echo",
      { text: "subprocess" },
      { cwd: "/tmp", maxChars: 1000 },
    );
    expect(result.ok).toBe(true);
    expect(result.output).toBe("echo:subprocess");
  });
});
