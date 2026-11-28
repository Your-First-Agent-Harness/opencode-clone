import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { McpClient, McpClientError, StdioTransport } from "../src/mcp";
import type { JsonRpcResponse, McpTransport } from "../src/mcp";

/** 内存假传输:按脚本应答,记录收到的请求帧 */
class FakeTransport implements McpTransport {
  readonly requests: { id: number; method: string; params?: unknown }[] = [];
  readonly notifications: string[] = [];
  private scripted: unknown[] = [];

  queue(result: unknown): this {
    this.scripted.push(result);
    return this;
  }

  async request(id: number, method: string, params?: unknown): Promise<JsonRpcResponse> {
    this.requests.push({ id, method, params });
    const result = this.scripted.shift();
    if (result instanceof Error) throw result;
    return { jsonrpc: "2.0", id, result } as JsonRpcResponse;
  }

  async notify(method: string): Promise<void> {
    this.notifications.push(method);
  }

  async close(): Promise<void> {}
}

describe("McpClient with fake transport", () => {
  test("initialize sends handshake then initialized notification", async () => {
    const transport = new FakeTransport().queue({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "fake", version: "9.9" },
    });
    const client = new McpClient(transport);
    const info = await client.initialize();

    expect(info).toEqual({ name: "fake", version: "9.9" });
    expect(transport.requests[0].method).toBe("initialize");
    expect(transport.requests[0].params).toMatchObject({
      protocolVersion: "2025-06-18",
      clientInfo: { name: "harness-ts" },
    });
    expect(transport.notifications).toContain("notifications/initialized");
  });

  test("request ids are monotonically increasing", async () => {
    const transport = new FakeTransport()
      .queue({ protocolVersion: "2025-06-18", serverInfo: { name: "f", version: "1" } })
      .queue({ tools: [] })
      .queue({ content: [], isError: false });
    const client = new McpClient(transport);
    await client.initialize();
    await client.listTools();
    await client.callTool("echo", { text: "hi" });

    const ids = transport.requests.map((r) => r.id);
    expect(ids).toEqual([1, 2, 3]);
    expect(transport.requests[2].params).toEqual({ name: "echo", arguments: { text: "hi" } });
  });

  test("tool calls before initialize are rejected", async () => {
    const client = new McpClient(new FakeTransport());
    await expect(client.listTools()).rejects.toThrow(/initialize/);
  });

  test("JSON-RPC error responses become McpClientError with code", async () => {
    const transport = new FakeTransport();
    // 手动构造错误响应
    transport.request = async (id: number) => {
      return { jsonrpc: "2.0", id, error: { code: -32601, message: "nope" } };
    };
    const client = new McpClient(transport);
    // initialize 内部也走 request,直接断言错误透传
    await expect(client.initialize()).rejects.toMatchObject({
      name: "McpClientError",
      code: -32601,
    });
  });
});

describe("StdioTransport with real subprocess", () => {
  const fixture = path.join(import.meta.dir, "fixtures", "mock-mcp-server.ts");
  let transport: StdioTransport | undefined;

  afterEach(async () => {
    await transport?.close();
    transport = undefined;
  });

  test("full handshake, tool listing and tool call over stdio", async () => {
    transport = new StdioTransport({ command: "bun", args: ["run", fixture], timeoutMs: 8000 });
    await transport.start();
    const client = new McpClient(transport);

    const server = await client.initialize();
    expect(server.name).toBe("mock-mcp");

    const tools = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["echo"]);
    expect(tools[0].inputSchema?.required).toEqual(["text"]);

    const result = await client.callTool("echo", { text: "hello-mcp" });
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toBe("echo:hello-mcp");
  });

  test("server-side tool error is surfaced via isError without throwing", async () => {
    transport = new StdioTransport({ command: "bun", args: ["run", fixture], timeoutMs: 8000 });
    await transport.start();
    const client = new McpClient(transport);
    await client.initialize();

    const result = await client.callTool("ghost", {});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("unknown tool");
  });

  test("request timeout rejects instead of hanging", async () => {
    // 一个永不响应的进程(bun 空跑 sleep)
    transport = new StdioTransport({
      command: "bun",
      args: ["-e", "setInterval(() => {}, 1_000_000)"],
      timeoutMs: 200,
    });
    await transport.start();
    await expect(transport.request(1, "tools/list")).rejects.toThrow(/timed out/);
  });
});
