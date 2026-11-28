/**
 * OpenAI 兼容 chat completions 流式客户端(D3 建立,D8 支持 tools)。
 * 裸 fetch 实现,不依赖 AI SDK:学习线协议本身,也保证任意兼容端点可接。
 */

import type { OpenAiToolSpec } from "../tool/types";
import { ChatStreamParser, iterSseData } from "./sse";
import type { ChatChunk, ChatMessage, WireChatMessage } from "./types";

export class ProviderError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
  ) {
    super(`provider request failed: HTTP ${status}${body ? ` — ${body.slice(0, 200)}` : ""}`);
    this.name = "ProviderError";
  }
}

export interface StreamChatOptions {
  signal?: AbortSignal;
  /** 采样温度等透传参数;MVP 只保留 temperature */
  temperature?: number;
  /** function-calling 工具描述,来自 ToolRegistry.definitions() */
  tools?: OpenAiToolSpec[];
}

function toWire(messages: ChatMessage[] | WireChatMessage[]): WireChatMessage[] {
  return messages.map((m): WireChatMessage => {
    // toolCallId 是应用侧 ChatMessage 的独有字段,据此区分两种消息形状
    if ("toolCallId" in m) {
      return {
        role: m.role,
        content: m.content,
        ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
      };
    }
    return m;
  });
}

/**
 * 发起一次流式对话,以 AsyncGenerator 产出 ChatChunk。
 * 网络/HTTP 错误以 ProviderError 抛出。
 */
export async function* streamChat(
  provider: { baseUrl: string; apiKey: string; model: string },
  messages: ChatMessage[] | WireChatMessage[],
  options: StreamChatOptions = {},
): AsyncGenerator<ChatChunk> {
  const response = await fetch(
    `${provider.baseUrl.replace(/\/$/, "")}/chat/completions`,
    {
      method: "POST",
      signal: options.signal,
      headers: {
        "content-type": "application/json",
        ...(provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: provider.model,
        messages: toWire(messages),
        stream: true,
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.tools && options.tools.length > 0 ? { tools: options.tools } : {}),
      }),
    },
  );

  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => "");
    throw new ProviderError(response.status, body);
  }

  const parser = new ChatStreamParser();
  for await (const data of iterSseData(response.body)) {
    for (const chunk of parser.push(data)) {
      yield chunk;
    }
  }
}

/** 便捷封装:只取拼接后的完整文本(无工具调用场景,如 NL→命令) */
export async function streamText(
  provider: { baseUrl: string; apiKey: string; model: string },
  messages: ChatMessage[] | WireChatMessage[],
  options: StreamChatOptions = {},
): Promise<string> {
  let text = "";
  for await (const chunk of streamChat(provider, messages, options)) {
    if (chunk.type === "text-delta") text += chunk.text;
  }
  return text;
}
