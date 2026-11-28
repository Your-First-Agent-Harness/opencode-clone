/**
 * OpenAI 兼容 chat completions 流式客户端(D3 建立,D8 支持 tools)。
 * 裸 fetch 实现,不依赖 AI SDK:学习线协议本身,也保证任意兼容端点可接。
 */

import type { TraceSink } from "../observability";
import type { OpenAiToolSpec } from "../tool/types";
import { ChatStreamParser, iterSseData } from "./sse";
import { DEFAULT_RETRY, isRetriableStatus, withRetry, type RetryConfig } from "./retry";
import type { ChatChunk, ChatMessage, WireChatMessage } from "./types";

export class ProviderError extends Error {
  /** 429/5xx 视为瞬时可重试,其余状态立即失败 */
  readonly retriable: boolean;
  constructor(
    public readonly status: number,
    public readonly body: string,
    /** 响应里的 Retry-After 原始头,重试退避时解析 */
    public readonly retryAfterHeader: string | null = null,
  ) {
    super(`provider request failed: HTTP ${status}${body ? ` — ${body.slice(0, 200)}` : ""}`);
    this.name = "ProviderError";
    this.retriable = isRetriableStatus(status);
  }
}

export interface StreamChatOptions {
  signal?: AbortSignal;
  /** 采样温度等透传参数;MVP 只保留 temperature */
  temperature?: number;
  /** function-calling 工具描述,来自 ToolRegistry.definitions() */
  tools?: OpenAiToolSpec[];
  /** 重试策略覆盖;省略用 DEFAULT_RETRY(maxRetries=3) */
  retry?: Partial<RetryConfig>;
  /** 测试注入:替换退避计时 */
  sleep?: (ms: number) => Promise<void>;
  /** 重试事件回调,供 trace/测试观测 */
  onRetry?: (event: { attempt: number; delayMs: number; reason: string }) => void;
  /** D21:脱敏 trace 落盘出口,省略时不记录 */
  trace?: TraceSink;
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
  const url = `${provider.baseUrl.replace(/\/$/, "")}/chat/completions`;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {}),
  };
  const payload = {
    model: provider.model,
    messages: toWire(messages),
    stream: true,
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    ...(options.tools && options.tools.length > 0 ? { tools: options.tools } : {}),
  };
  const trace = options.trace;
  trace?.record({ type: "http-request", url, headers, method: "POST", body: payload });

  // 重试只覆盖 fetch + 响应头校验;流一旦开始产出就不再透明重试
  const response = await withRetry(
    async () => {
      const r = await fetch(url, { method: "POST", signal: options.signal, headers, body: JSON.stringify(payload) });
      if (!r.ok || !r.body) {
        const body = await r.text().catch(() => "");
        trace?.record({ type: "http-error", status: r.status, body: body.slice(0, 500) });
        throw new ProviderError(r.status, body, r.headers.get("retry-after"));
      }
      return r;
    },
    {
      ...DEFAULT_RETRY,
      ...options.retry,
      signal: options.signal,
      ...(options.sleep ? { sleep: options.sleep } : {}),
      onRetry: (event) => {
        trace?.record({ type: "retry", ...event });
        options.onRetry?.(event);
      },
    },
  );

  // withRetry 的泛型返回不保留闭包内的 body 非空收窄,出口再校验一次
  if (!response.body) {
    throw new ProviderError(response.status, "response body is empty");
  }
  trace?.record({ type: "http-response", status: response.status, contentType: response.headers.get("content-type") });

  const parser = new ChatStreamParser();
  const counts: Record<string, number> = {};
  let finishReason: string | undefined;
  for await (const data of iterSseData(response.body)) {
    for (const chunk of parser.push(data)) {
      counts[chunk.type] = (counts[chunk.type] ?? 0) + 1;
      if (chunk.type === "done") finishReason = chunk.finishReason;
      yield chunk;
    }
  }
  trace?.record({ type: "stream-end", counts, finishReason });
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
