/**
 * Provider 层聊天协议类型。
 * D3 建立流式分片;D8 扩展线协议消息以支持 function-calling 回灌。
 */

export type ChatRole = "system" | "user" | "assistant" | "tool";

/** 应用侧的简单消息(无工具调用场景) */
export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** tool 消息关联的工具调用 id */
  toolCallId?: string;
}

/** 线上的工具调用形状(OpenAI chat completions) */
export interface WireToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    /** 模型给出的原始 JSON 字符串,执行前解析 */
    arguments: string;
  };
}

/** 线上消息:assistant 可携带 tool_calls,tool 角色带 tool_call_id 回灌结果 */
export interface WireChatMessage {
  role: ChatRole;
  content: string | null;
  tool_calls?: WireToolCall[];
  tool_call_id?: string;
}

/** 流式分片:文本增量 / 工具调用增量(参数为累积快照)/ 结束信号 */
export type ChatChunk =
  | { type: "text-delta"; text: string }
  | { type: "tool-call-delta"; toolCallId: string; name: string; argumentsJson: string }
  | { type: "done"; finishReason: "stop" | "tool-calls" | "length" };
