/**
 * Agent 主循环 v1(D8 建立,D9 加事件回调与取消)。
 *
 * 行为契约(见 docs/research/01-agent-loop.md):
 * 装配消息 → 流式请求(带工具表)→ 消费文本/工具调用 → 工具执行 →
 * 结果以 tool 消息回灌 → 重复直到模型不再调用工具、达到 maxSteps 或被取消。
 *
 * 设计要点:
 * - chat 函数可注入,测试用录制 chunk 驱动,零网络
 * - onEvent 把流式过程暴露给渲染层(D9 CLI),loop 本身不碰终端
 * - 工具参数坏 JSON / 执行失败都收敛为 tool 消息回灌,会话不中断
 * - AbortError 优雅收敛为 stopReason:"cancelled",不向调用方抛异常
 */

import type { CompactionConfig, ProviderConfig } from "../config";
import { compactMessages, shouldCompact } from "../session/compaction";
import type { TraceSink } from "../observability";
import type { PermissionPolicy } from "../permission";
import type { ChatChunk, WireChatMessage } from "../provider";
import { streamChat } from "../provider";
import type { RetryConfig } from "../provider/retry";
import type { ToolContext, ToolRegistry, ToolResult } from "../tool";

export type ChatFn = typeof streamChat;

export interface RawToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface ExecutedToolCall extends RawToolCall {
  result: ToolResult;
}

export interface AgentStep {
  /** 第几个工具回合(从 1 开始) */
  index: number;
  /** 该回合模型同时给出的文本(可能为空) */
  text: string;
  toolCalls: ExecutedToolCall[];
}

/** 流向渲染层的事件;渲染层决定如何展示,loop 不假设终端形态 */
export type AgentEvent =
  | { type: "text-delta"; text: string }
  | { type: "tool-start"; toolCallId: string; name: string; argumentsJson: string }
  | { type: "tool-end"; toolCallId: string; name: string; result: ToolResult }
  | { type: "step"; index: number };

export interface AgentRunResult {
  steps: AgentStep[];
  finalText: string;
  stopReason: "finished" | "max-steps" | "cancelled";
}

export interface RunAgentOptions {
  provider: ProviderConfig;
  registry: ToolRegistry;
  prompt: string;
  systemPrompt?: string;
  cwd: string;
  maxChars: number;
  maxSteps: number;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
  /** 权限切面;省略时保持全放行(D8 行为),注入后每个工具执行前裁决 */
  policy?: PermissionPolicy;
  /** 测试注入的聊天下发;生产默认用裸 fetch 的 streamChat */
  chat?: ChatFn;
  /** resume 场景的历史线消息,会放在本轮 user 消息之前 */
  initialMessages?: WireChatMessage[];
  /** 压缩配置;省略或 enabled:false 时不压缩 */
  compaction?: CompactionConfig;
  /** provider 瞬时故障退避策略;省略走 provider 内置默认 */
  retry?: RetryConfig;
  /** D21:脱敏 trace 出口,透传给 provider */
  trace?: TraceSink;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** 权限切面:deny 不触达工具实现,直接回灌结构化拒绝;无 policy 时全放行 */
async function executeGuarded(
  policy: PermissionPolicy | undefined,
  registry: ToolRegistry,
  name: string,
  input: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  if (policy) {
    const verdict = await policy.decide(
      { tool: name, input: input as Record<string, unknown> },
      { cwd: ctx.cwd },
    );
    if (verdict === "deny") {
      return { ok: false, output: "", error: `permission denied by policy: ${name}` };
    }
  }
  return registry.execute(name, input, ctx);
}

/** 消费一次模型回合的流,累积文本与工具调用最终快照(parser 的 delta 已是累积值) */
async function consumeTurn(
  stream: AsyncGenerator<ChatChunk>,
  onEvent?: (event: AgentEvent) => void,
): Promise<{ text: string; toolCalls: RawToolCall[] }> {
  let text = "";
  const calls = new Map<string, RawToolCall>();
  for await (const chunk of stream) {
    if (chunk.type === "text-delta") {
      text += chunk.text;
      onEvent?.({ type: "text-delta", text: chunk.text });
    } else if (chunk.type === "tool-call-delta") {
      calls.set(chunk.toolCallId, {
        id: chunk.toolCallId,
        name: chunk.name,
        argumentsJson: chunk.argumentsJson,
      });
    }
  }
  return { text, toolCalls: [...calls.values()] };
}

export async function runAgentLoop(options: RunAgentOptions): Promise<AgentRunResult> {
  const {
    provider,
    registry,
    prompt,
    systemPrompt,
    cwd,
    maxChars,
    maxSteps,
    signal,
    onEvent,
    policy,
    chat = streamChat,
  } = options;

  const messages: WireChatMessage[] = [];
  if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
  if (options.initialMessages) messages.push(...options.initialMessages);
  messages.push({ role: "user", content: prompt });

  const steps: AgentStep[] = [];
  const toolCtx: ToolContext = { cwd, maxChars, signal };

  for (let stepIndex = 1; stepIndex <= maxSteps; stepIndex++) {
    onEvent?.({ type: "step", index: stepIndex });

    if (options.compaction && shouldCompact(messages, options.compaction)) {
      messages.splice(0, messages.length, ...compactMessages(messages, options.compaction));
    }

    let turn: { text: string; toolCalls: RawToolCall[] };
    try {
      turn = await consumeTurn(
        chat(provider, messages, {
          tools: registry.definitions(),
          signal,
          ...(options.retry ? { retry: options.retry } : {}),
          ...(options.trace ? { trace: options.trace } : {}),
        }),
        onEvent,
      );
    } catch (error) {
      if (isAbortError(error)) {
        return { steps, finalText: "", stopReason: "cancelled" };
      }
      throw error;
    }
    const { text, toolCalls } = turn;

    // assistant 消息先入历史:有工具调用时 content 允许为 null
    messages.push({
      role: "assistant",
      content: toolCalls.length > 0 ? (text || null) : text,
      ...(toolCalls.length > 0
        ? {
            tool_calls: toolCalls.map((call) => ({
              id: call.id,
              type: "function" as const,
              function: { name: call.name, arguments: call.argumentsJson },
            })),
          }
        : {}),
    });

    // 无工具调用 → 任务结束
    if (toolCalls.length === 0) {
      return { steps, finalText: text, stopReason: "finished" };
    }

    // 逐个执行并回灌(顺序执行,与 D10 权限裁决的切面方向一致)
    const executed: ExecutedToolCall[] = [];
    for (const call of toolCalls) {
      if (signal?.aborted) return { steps, finalText: "", stopReason: "cancelled" };
      onEvent?.({
        type: "tool-start",
        toolCallId: call.id,
        name: call.name,
        argumentsJson: call.argumentsJson,
      });

      let input: unknown;
      try {
        input = call.argumentsJson.trim() === "" ? {} : JSON.parse(call.argumentsJson);
      } catch {
        const result: ToolResult = {
          ok: false,
          output: "",
          error: `tool arguments are not valid JSON: ${call.argumentsJson}`,
        };
        executed.push({ ...call, result });
        onEvent?.({ type: "tool-end", toolCallId: call.id, name: call.name, result });
        messages.push({ role: "tool", tool_call_id: call.id, content: result.error! });
        continue;
      }

      const result = await executeGuarded(policy, registry, call.name, input, toolCtx);
      executed.push({ ...call, result });
      onEvent?.({ type: "tool-end", toolCallId: call.id, name: call.name, result });
      const content = result.ok
        ? result.output
        : [result.output, result.error].filter(Boolean).join("\n");
      messages.push({ role: "tool", tool_call_id: call.id, content });
    }

    steps.push({ index: stepIndex, text, toolCalls: executed });
  }

  return { steps, finalText: "", stopReason: "max-steps" };
}
