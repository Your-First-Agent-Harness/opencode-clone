/**
 * 会话应用层(D12):把配置、工具注册表、权限、存储与 agent 主循环装配成
 * 可被 CLI/REPL 复用的 SessionApp,负责每轮对话的落盘与历史还原。
 */

import {
  buildSystemPrompt,
  collectEnvironment,
  runAgentLoop,
  type AgentEvent,
  type AgentRunResult,
  type ChatFn,
} from "../agent";
import type { HarnessConfig } from "../config";
import type { TraceSink } from "../observability";
import type { PermissionPolicy } from "../permission";
import type { WireChatMessage } from "../provider";
import {
  createAssistantMessage,
  createUserMessage,
  SessionStore,
  type Message,
  type Part,
} from "./index";
import type { ToolRegistry } from "../tool";

export interface SessionAppOptions {
  config: HarnessConfig;
  registry: ToolRegistry;
  store: SessionStore;
  policy: PermissionPolicy;
  cwd: string;
  onEvent?: (event: AgentEvent) => void;
  chat?: ChatFn;
  trace?: TraceSink;
}

export class SessionApp {
  private sessionId?: string;
  private initialMessages: WireChatMessage[] = [];

  constructor(private readonly options: SessionAppOptions) {}

  get id(): string | undefined {
    return this.sessionId;
  }

  async start(sessionId?: string): Promise<string> {
    const meta = await this.options.store.createSession({
      ...(sessionId ? { id: sessionId } : {}),
      cwd: this.options.cwd,
      model: this.options.config.provider.model,
    });
    this.sessionId = meta.id;
    return meta.id;
  }

  /** 接续已有会话:校验存在并把磁盘历史还原为线协议上下文 */
  async resume(sessionId: string): Promise<string> {
    await this.options.store.cleanupTempFiles(sessionId);
    await this.options.store.getMeta(sessionId); // 不存在则抛 SessionStoreError
    const history = await this.options.store.loadMessages(sessionId);
    this.initialMessages = messagesToWire(history);
    this.sessionId = sessionId;
    return sessionId;
  }

  /** 执行一轮用户任务:落盘用户消息 → 跑主循环 → 落盘 assistant 消息 */
  async turn(prompt: string): Promise<AgentRunResult> {
    if (!this.sessionId) throw new Error("session not started; call start() first");
    const { config, registry, store, policy, cwd, onEvent, chat, trace } = this.options;

    await store.appendMessage(this.sessionId, createUserMessage(prompt));

    const environment = await collectEnvironment(cwd);
    const systemPrompt = buildSystemPrompt({
      env: environment,
      tools: registry.definitions(),
    });

    const result = await runAgentLoop({
      systemPrompt,
      provider: config.provider,
      registry,
      policy,
      prompt,
      cwd,
      maxChars: config.toolOutput.maxChars,
      maxSteps: config.agent.maxSteps,
      onEvent,
      initialMessages: this.initialMessages,
      compaction: config.compaction,
      retry: config.retry,
      ...(chat ? { chat } : {}),
      ...(trace ? { trace } : {}),
    });

    // 本轮对话并入初始上下文,保证同会话后续轮次携带完整历史
    this.initialMessages = [
      ...this.initialMessages,
      { role: "user", content: prompt },
      ...this.assistantTurnToWire(result),
    ];

    await store.appendMessage(this.sessionId, this.toAssistantMessage(result));
    return result;
  }

  /** resume:读出历史消息并转成线协议,作为下一轮循环的初始上下文 */
  async history(): Promise<Message[]> {
    if (!this.sessionId) throw new Error("session not started; call start() first");
    return this.options.store.loadMessages(this.sessionId);
  }

  /** 本轮结果转线协议,用于会话内多轮上下文累积 */
  private assistantTurnToWire(result: AgentRunResult): WireChatMessage[] {
    const wire: WireChatMessage[] = [];
    const toolCalls: NonNullable<WireChatMessage["tool_calls"]> = [];
    const toolReplies: WireChatMessage[] = [];
    let text = "";

    for (const step of result.steps) {
      text += step.text;
      for (const call of step.toolCalls) {
        toolCalls.push({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.argumentsJson },
        });
        toolReplies.push({
          role: "tool",
          tool_call_id: call.id,
          content: call.result.ok ? call.result.output : (call.result.error ?? ""),
        });
      }
    }
    if (result.finalText) text += result.finalText;

    if (toolCalls.length > 0) {
      wire.push({ role: "assistant", content: text || null, tool_calls: toolCalls });
      wire.push(...toolReplies);
    } else {
      wire.push({ role: "assistant", content: text });
    }
    return wire;
  }

  private toAssistantMessage(result: AgentRunResult): Message {
    const parts: Part[] = [];
    for (const step of result.steps) {
      if (step.text) parts.push({ type: "text", text: step.text });
      for (const call of step.toolCalls) {
        parts.push({
          type: "tool",
          toolCallId: call.id,
          name: call.name,
          argumentsJson: call.argumentsJson,
          state: call.result.ok ? "completed" : "error",
          ...(call.result.ok ? { output: call.result.output } : { error: call.result.error }),
        });
      }
    }
    if (result.finalText) parts.push({ type: "text", text: result.finalText });

    return createAssistantMessage(
      { providerId: "openai-compat", modelId: this.options.config.provider.model },
      parts,
    );
  }
}

/**
 * 把持久化的 Message[] 转回线协议消息,供 resume 后继续对话。
 * 工具 Part 还原为 assistant tool_calls + 对应 tool 结果消息的配对结构。
 */
export function messagesToWire(messages: Message[]): WireChatMessage[] {
  const wire: WireChatMessage[] = [];

  for (const message of messages) {
    if (message.info.role === "user") {
      const text = message.parts
        .filter((p): p is Extract<Part, { type: "text" }> => p.type === "text")
        .map((p) => p.text)
        .join("\n");
      wire.push({ role: "user", content: text });
      continue;
    }

    if (message.info.role === "assistant") {
      const text = message.parts
        .filter((p): p is Extract<Part, { type: "text" }> => p.type === "text")
        .map((p) => p.text)
        .join("\n");
      const toolParts = message.parts.filter(
        (p): p is Extract<Part, { type: "tool" }> => p.type === "tool",
      );

      if (toolParts.length === 0) {
        wire.push({ role: "assistant", content: text });
        continue;
      }

      wire.push({
        role: "assistant",
        content: text || null,
        tool_calls: toolParts.map((p) => ({
          id: p.toolCallId,
          type: "function" as const,
          function: { name: p.name, arguments: p.argumentsJson },
        })),
      });
      for (const part of toolParts) {
        wire.push({
          role: "tool",
          tool_call_id: part.toolCallId,
          content: part.state === "completed" ? (part.output ?? "") : (part.error ?? ""),
        });
      }
    }
  }

  return wire;
}
