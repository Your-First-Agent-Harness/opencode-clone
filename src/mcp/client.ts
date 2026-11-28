/**
 * MCP 客户端(D15):在传输层之上封装 initialize 握手与工具调用。
 * 传输可注入,单测用内存假传输,集成测试用 StdioTransport + 真实子进程。
 */

import {
  MCP_PROTOCOL_VERSION,
  type JsonRpcResponse,
  type McpCallResult,
  type McpToolInfo,
} from "./protocol";
import type { McpTransport } from "./transport";
import { McpTransportError } from "./transport";

export class McpClientError extends Error {
  constructor(
    message: string,
    public readonly code?: number,
  ) {
    super(message);
    this.name = "McpClientError";
  }
}

export interface ServerInfo {
  name: string;
  version: string;
}

export class McpClient {
  private id = 0;
  private initialized = false;

  constructor(private readonly transport: McpTransport) {}

  private nextId(): number {
    return ++this.id;
  }

  private async request<T>(method: string, params?: unknown): Promise<T> {
    const response: JsonRpcResponse = await this.transport.request(
      this.nextId(),
      method,
      params,
    );
    if (response.error) {
      throw new McpClientError(response.error.message, response.error.code);
    }
    return response.result as T;
  }

  async initialize(clientName = "harness-ts", clientVersion = "0.0.1"): Promise<ServerInfo> {
    const result = await this.request<{
      protocolVersion: string;
      serverInfo: ServerInfo;
    }>("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: { tools: {} },
      clientInfo: { name: clientName, version: clientVersion },
    });
    await this.transport.notify("notifications/initialized");
    this.initialized = true;
    return result.serverInfo;
  }

  async listTools(): Promise<McpToolInfo[]> {
    this.assertReady();
    const result = await this.request<{ tools: McpToolInfo[] }>("tools/list");
    return result.tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    this.assertReady();
    return this.request<McpCallResult>("tools/call", { name, arguments: args });
  }

  async close(): Promise<void> {
    await this.transport.close();
  }

  private assertReady(): void {
    if (!this.initialized) throw new McpTransportError("client not initialized; call initialize() first");
  }
}
