/**
 * Provider 层最小类型(Day 1 骨架)。
 * D3 在此基础上实现 OpenAI 兼容 chat completions + SSE 流式客户端。
 * 统一读取 HARNESS_BASE_URL / HARNESS_API_KEY / HARNESS_MODEL 三个环境变量。
 */

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** tool 消息关联的工具调用 id,D8 agent loop 时启用 */
  toolCallId?: string;
}

/** 流式分片:文本增量 / 工具调用增量 / 结束信号,Day 1 只声明不实现 */
export type ChatChunk =
  | { type: "text-delta"; text: string }
  | { type: "tool-call-delta"; toolCallId: string; name: string; argumentsJson: string }
  | { type: "done"; finishReason: "stop" | "tool-calls" | "length" };

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export function loadProviderConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  return {
    baseUrl: env.HARNESS_BASE_URL ?? "http://localhost:11434/v1",
    apiKey: env.HARNESS_API_KEY ?? "",
    model: env.HARNESS_MODEL ?? "local-model",
  };
}
