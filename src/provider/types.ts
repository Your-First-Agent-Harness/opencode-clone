/**
 * Provider 层聊天协议类型(D1 建立,D3 实现 SSE 客户端时消费)。
 * 配置入口统一收敛到 src/config;本文件只描述线上报文形状。
 */

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** tool 消息关联的工具调用 id,D8 agent loop 时启用 */
  toolCallId?: string;
}

/** 流式分片:文本增量 / 工具调用增量 / 结束信号,D3 起逐步实现 */
export type ChatChunk =
  | { type: "text-delta"; text: string }
  | { type: "tool-call-delta"; toolCallId: string; name: string; argumentsJson: string }
  | { type: "done"; finishReason: "stop" | "tool-calls" | "length" };
