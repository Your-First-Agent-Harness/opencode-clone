/**
 * MCP 传输抽象(D15)。
 * Client 只依赖本接口:内存假传输做单测,StdioTransport 接真实子进程。
 */

import type { JsonRpcResponse } from "./protocol";

export interface McpTransport {
  /** 发送一条 JSON-RPC 请求并等待匹配 id 的响应 */
  request(id: number, method: string, params?: unknown): Promise<JsonRpcResponse>;
  /** 发送单向通知(无 id,不等待响应) */
  notify(method: string, params?: unknown): Promise<void>;
  close(): Promise<void>;
}

export class McpTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpTransportError";
  }
}
