/**
 * OpenAI 兼容 chat completions 的 SSE 事件解析(D3)。
 * 纯逻辑、无网络依赖:输入单个 `data:` 负载,输出 ChatChunk;
 * 工具调用的 arguments 是分片到达的,这里按 index 累积后产出完整快照。
 */

import type { ChatChunk } from "./types";

interface ToolCallState {
  id: string;
  name: string;
  argumentsJson: string;
}

/** OpenAI 流式报文中我们关心的最小形状(多余字段忽略) */
interface StreamChunkJson {
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
}

export class ChatStreamParser {
  private toolCalls = new Map<number, ToolCallState>();

  /** 处理一条 SSE data 负载;[DONE] 与无法识别的负载返回空数组 */
  push(data: string): ChatChunk[] {
    const payload = data.trim();
    if (payload === "" || payload === "[DONE]") return [];

    let json: StreamChunkJson;
    try {
      json = JSON.parse(payload) as StreamChunkJson;
    } catch {
      // 单个坏帧不应杀死整个流,跳过并留给上层日志(D21 trace 落地)
      return [];
    }

    const choice = json.choices?.[0];
    if (!choice) return [];
    const chunks: ChatChunk[] = [];
    const delta = choice.delta;

    if (typeof delta?.content === "string" && delta.content.length > 0) {
      chunks.push({ type: "text-delta", text: delta.content });
    }

    for (const call of delta?.tool_calls ?? []) {
      const state = this.toolCalls.get(call.index) ?? {
        id: call.id ?? `call_${call.index}`,
        name: "",
        argumentsJson: "",
      };
      if (call.function?.name) state.name = call.function.name;
      if (call.function?.arguments) state.argumentsJson += call.function.arguments;
      this.toolCalls.set(call.index, state);
      chunks.push({
        type: "tool-call-delta",
        toolCallId: state.id,
        name: state.name,
        argumentsJson: state.argumentsJson,
      });
    }

    if (choice.finish_reason) {
      const reason = choice.finish_reason;
      chunks.push({
        type: "done",
        finishReason: reason === "tool_calls" ? "tool-calls" : reason === "length" ? "length" : "stop",
      });
    }
    return chunks;
  }
}

/**
 * 把字节流切分成 SSE data 负载序列。
 * 正确处理事件跨网络分片:内部维护半行 buffer,只在遇到换行时产出。
 */
export async function* iterSseData(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
        buffer = buffer.slice(newlineIndex + 1);
        if (line.startsWith("data:")) {
          yield line.slice(5).trimStart();
        }
      }
    }
    buffer += decoder.decode();
    if (buffer.startsWith("data:")) yield buffer.slice(5).trimStart();
  } finally {
    reader.releaseLock();
  }
}
