/**
 * MCP JSON-RPC 2.0 线协议类型(D15)。
 * 只描述本项目用到的子集:initialize、tools/list、tools/call 与通知。
 */

export const JSONRPC_VERSION = "2.0" as const;
export const MCP_PROTOCOL_VERSION = "2025-06-18" as const;

export interface JsonRpcRequest {
  jsonrpc: typeof JSONRPC_VERSION;
  id: number;
  method: string;
  params?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: typeof JSONRPC_VERSION;
  method: string;
  params?: unknown;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: typeof JSONRPC_VERSION;
  id: number;
  result?: unknown;
  error?: JsonRpcError;
}

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: {
    type: "object";
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

export interface McpToolContent {
  type: "text";
  text: string;
}

export interface McpCallResult {
  content: McpToolContent[];
  isError?: boolean;
}

export function isJsonRpcResponse(value: unknown): value is JsonRpcResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { jsonrpc?: unknown }).jsonrpc === JSONRPC_VERSION &&
    typeof (value as { id?: unknown }).id === "number"
  );
}
