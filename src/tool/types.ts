/**
 * Tool 抽象(D5)。
 *
 * 行为对标上游 tool/plugin/ 一文件一工具的模式:每个工具自带参数规格与 execute,
 * 注册表统一校验入参、执行、截断输出。MVP 用轻量 ParamSpec 自描述,不引 schema 库。
 */

export type ParamType = "string" | "number" | "boolean";

export interface ParamSpec {
  type: ParamType;
  description?: string;
  /** 枚举约束;省略则不限制取值 */
  enum?: (string | number)[];
  /** 默认 true;显式标 false 时可省略 */
  required?: boolean;
}

export interface ToolContext {
  /** 工具执行的工作目录,所有路径类操作以此为根(D24 安全对抗的边界) */
  cwd: string;
  /** 输出截断阈值,来自 config.toolOutput.maxChars */
  maxChars: number;
  /** 取消信号,D9 接入主循环中断 */
  signal?: AbortSignal;
}

export interface ToolResult {
  ok: boolean;
  /** 给模型看的文本输出(失败时也尽量带上下文) */
  output: string;
  error?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, ParamSpec>;
  /**
   * 透传模式:跳过本地参数校验,入参原样交给 execute。
   * 用于 MCP 适配工具——参数 schema 由远端 server 持有并校验。
   */
  passthrough?: boolean;
  execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

/** OpenAI function-calling 线协议中的工具描述形状 */
export interface OpenAiToolSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, unknown>;
      required: string[];
      additionalProperties: boolean;
    };
  };
}

export function isRequired(spec: ParamSpec): boolean {
  return spec.required !== false;
}

/** 把自描述参数规格翻译成 OpenAI JSON Schema,供 D8 主循环发给模型 */
export function toOpenAiTool(tool: ToolDefinition): OpenAiToolSpec {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [name, spec] of Object.entries(tool.parameters)) {
    const property: Record<string, unknown> = { type: spec.type };
    if (spec.description) property.description = spec.description;
    if (spec.enum) property.enum = spec.enum;
    properties[name] = property;
    if (isRequired(spec)) required.push(name);
  }

  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: { type: "object", properties, required, additionalProperties: false },
    },
  };
}

/** 输出截断:保留前缀并明示丢失量,避免模型误以为拿到完整输出 */
export function truncateOutput(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const dropped = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n...[truncated ${dropped} chars]`;
}
