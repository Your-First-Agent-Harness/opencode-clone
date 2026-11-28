/**
 * 上下文压缩(D13)。
 *
 * MVP 采用确定性规则压缩(不调用 LLM,离线可测):
 * 保留首条 system 与最近 keepRecent 条消息,中间历史折叠为一条 system 摘要,
 * 摘要记录消息统计与最早的用户请求,给模型保留任务线索。
 * LLM 语义摘要列为 stretch,接口位置已在 summarize 函数预留。
 */

import type { CompactionConfig } from "../config";
import type { WireChatMessage } from "../provider";

/** 粗略 token 估算:英文约 4 字符/token,中文偏保守;D26 soak 用它做预算断言 */
export function estimateTokens(messages: WireChatMessage[]): number {
  let chars = 0;
  for (const message of messages) {
    if (typeof message.content === "string") chars += message.content.length;
    for (const call of message.tool_calls ?? []) {
      chars += call.function.name.length + call.function.arguments.length;
    }
  }
  return Math.ceil(chars / 4);
}

export function shouldCompact(messages: WireChatMessage[], config: CompactionConfig): boolean {
  return config.enabled && messages.length >= config.maxMessages;
}

function summarize(folded: WireChatMessage[]): string {
  let userTurns = 0;
  let assistantTurns = 0;
  let toolResults = 0;
  const earliestRequests: string[] = [];

  for (const message of folded) {
    if (message.role === "user") {
      userTurns++;
      if (typeof message.content === "string" && earliestRequests.length < 3) {
        const preview = message.content.replace(/\s+/g, " ").trim().slice(0, 120);
        if (preview) earliestRequests.push(preview);
      }
    }
    if (message.role === "assistant") assistantTurns++;
    if (message.role === "tool") toolResults++;
  }

  const lines = [
    `[compacted earlier context: ${folded.length} messages]`,
    `- user turns: ${userTurns}, assistant turns: ${assistantTurns}, tool results: ${toolResults}`,
  ];
  if (earliestRequests.length > 0) {
    lines.push("- earliest user requests:");
    earliestRequests.forEach((request, index) => lines.push(`  ${index + 1}. "${request}"`));
  }
  return lines.join("\n");
}

export function compactMessages(
  messages: WireChatMessage[],
  config: CompactionConfig,
): WireChatMessage[] {
  if (!shouldCompact(messages, config)) return messages;

  const leadingSystem: WireChatMessage[] =
    messages[0]?.role === "system" ? [messages[0]] : [];
  const bodyStart = leadingSystem.length;
  const keepRecent = Math.min(config.keepRecent, messages.length - bodyStart);
  const folded = messages.slice(bodyStart, messages.length - keepRecent);
  const recent = messages.slice(messages.length - keepRecent);

  if (folded.length === 0) return messages;

  const summary: WireChatMessage = { role: "system", content: summarize(folded) };
  return [...leadingSystem, summary, ...recent];
}
