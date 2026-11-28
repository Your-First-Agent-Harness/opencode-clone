/**
 * 会话消息模型(D4)。
 *
 * 行为对标上游 session/message.ts 的 Message{info,parts} 与 Tool Part 状态机,
 * 独立净室实现:判别联合 + 手写校验,不引入 schema 库(与 D2 不引 effect 的裁剪一致)。
 * D8 的 agent loop 会把 provider 的 ChatChunk 落为这里的 Part。
 */

export const SCHEMA_VERSION = 1;

export type Role = "user" | "assistant" | "system";

export type ToolState = "pending" | "running" | "completed" | "error";

export interface TextPart {
  type: "text";
  text: string;
}

export interface ReasoningPart {
  type: "reasoning";
  text: string;
}

export interface ToolPart {
  type: "tool";
  toolCallId: string;
  name: string;
  /** 模型给出的工具入参(原始 JSON 字符串,执行前解析) */
  argumentsJson: string;
  state: ToolState;
  /** completed 时的工具输出(已按 toolOutput.maxChars 截断) */
  output?: string;
  /** error 时的错误信息 */
  error?: string;
}

export type Part = TextPart | ReasoningPart | ToolPart;

export interface MessageInfo {
  role: Role;
  /** 发起模型标识;user/system 消息为 undefined */
  providerId?: string;
  modelId?: string;
  /** 创建时间,Unix 毫秒 */
  time: number;
}

export interface Message {
  id: string;
  info: MessageInfo;
  parts: Part[];
}

/** 落盘信封:带版本号,未来格式演进时做迁移 */
export interface Envelope {
  schemaVersion: number;
  message: Message;
}

export class MessageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MessageValidationError";
  }
}

function newId(): string {
  return crypto.randomUUID();
}

export function createUserMessage(text: string, time: number = Date.now()): Message {
  return { id: newId(), info: { role: "user", time }, parts: [{ type: "text", text }] };
}

export function createAssistantMessage(
  model: { providerId: string; modelId: string },
  parts: Part[] = [],
  time: number = Date.now(),
): Message {
  return {
    id: newId(),
    info: { role: "assistant", providerId: model.providerId, modelId: model.modelId, time },
    parts,
  };
}

export function createToolPart(
  toolCallId: string,
  name: string,
  argumentsJson: string,
  state: ToolState = "pending",
): ToolPart {
  return { type: "tool", toolCallId, name, argumentsJson, state };
}

/** 工具 Part 的状态迁移;非法迁移抛错,防止回退/跳跃造成状态机损坏 */
const ALLOWED_TRANSITIONS: Record<ToolState, ToolState[]> = {
  pending: ["running", "error"],
  running: ["completed", "error"],
  completed: [],
  error: [],
};

export function transitionToolPart(part: ToolPart, next: ToolState, patch?: Partial<ToolPart>): ToolPart {
  if (!ALLOWED_TRANSITIONS[part.state].includes(next)) {
    throw new MessageValidationError(
      `illegal tool state transition: ${part.state} -> ${next} (tool=${part.name})`,
    );
  }
  return { ...part, ...patch, state: next };
}

export function serializeMessage(message: Message): string {
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, message } satisfies Envelope);
}

function validatePart(value: unknown): Part {
  if (typeof value !== "object" || value === null) {
    throw new MessageValidationError("part must be an object");
  }
  const v = value as Record<string, unknown>;
  switch (v.type) {
    case "text":
    case "reasoning":
      if (typeof v.text !== "string") throw new MessageValidationError(`${v.type} part requires string text`);
      return { type: v.type, text: v.text };
    case "tool": {
      for (const key of ["toolCallId", "name", "argumentsJson"] as const) {
        if (typeof v[key] !== "string") throw new MessageValidationError(`tool part requires string ${key}`);
      }
      const state = v.state as ToolState;
      if (!["pending", "running", "completed", "error"].includes(state)) {
        throw new MessageValidationError(`unknown tool state: ${String(v.state)}`);
      }
      return {
        type: "tool",
        toolCallId: v.toolCallId as string,
        name: v.name as string,
        argumentsJson: v.argumentsJson as string,
        state,
        ...(typeof v.output === "string" ? { output: v.output } : {}),
        ...(typeof v.error === "string" ? { error: v.error } : {}),
      };
    }
    default:
      throw new MessageValidationError(`unknown part type: ${String(v.type)}`);
  }
}

export function deserializeMessage(raw: string): Message {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new MessageValidationError(
      `message envelope is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new MessageValidationError("envelope must be an object");
  }
  const envelope = parsed as Partial<Envelope>;
  if (envelope.schemaVersion !== SCHEMA_VERSION) {
    throw new MessageValidationError(
      `unsupported schemaVersion: ${String(envelope.schemaVersion)} (expected ${SCHEMA_VERSION})`,
    );
  }
  const message = envelope.message as unknown;
  if (typeof message !== "object" || message === null) {
    throw new MessageValidationError("envelope.message missing");
  }
  const m = message as Record<string, unknown>;
  if (typeof m.id !== "string" || typeof m.info !== "object") {
    throw new MessageValidationError("message requires string id and info object");
  }
  const info = m.info as Record<string, unknown>;
  if (!["user", "assistant", "system"].includes(String(info.role)) || typeof info.time !== "number") {
    throw new MessageValidationError("invalid message info");
  }
  if (!Array.isArray(m.parts)) throw new MessageValidationError("message.parts must be an array");
  return {
    id: m.id,
    info: info as unknown as Message["info"],
    parts: m.parts.map(validatePart),
  };
}
