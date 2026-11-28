/**
 * Tool 注册表(D5)。
 * 职责:注册唯一性、入参校验、统一执行(异常收敛为结果对象)、输出截断。
 * D8 的 agent loop 只与本类打交道,不直接碰具体工具实现。
 */

import {
  isRequired,
  toOpenAiTool,
  truncateOutput,
  type OpenAiToolSpec,
  type ParamSpec,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
} from "./types";

export class ToolRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolRegistryError";
  }
}

const TYPE_CHECK: Record<ParamSpec["type"], (value: unknown) => boolean> = {
  string: (v) => typeof v === "string",
  number: (v) => typeof v === "number" && Number.isFinite(v),
  boolean: (v) => typeof v === "boolean",
};

export class ToolRegistry {
  private tools = new Map<string, ToolDefinition>();

  register(tool: ToolDefinition): this {
    if (this.tools.has(tool.name)) {
      throw new ToolRegistryError(`tool already registered: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
    return this;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): ToolDefinition {
    const tool = this.tools.get(name);
    if (!tool) throw new ToolRegistryError(`unknown tool: ${name}`);
    return tool;
  }

  list(): ToolDefinition[] {
    return [...this.tools.values()];
  }

  /** 模型可见的全部工具描述 */
  definitions(): OpenAiToolSpec[] {
    return this.list().map(toOpenAiTool);
  }

  /**
   * 校验并执行工具。
   * 与 get() 不同,任何运行期问题(未知工具/坏参数/执行异常)都收敛为 ok:false 结果,
   * 让 D8 的循环可以把错误回灌给模型,而不是炸掉整个会话。
   */
  async execute(
    name: string,
    rawInput: unknown,
    ctx: ToolContext,
  ): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return { ok: false, output: "", error: `unknown tool: ${name}` };
    }
    if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) {
      return {
        ok: false,
        output: "",
        error: `tool ${name} expects a JSON object argument, got: ${typeof rawInput}`,
      };
    }

    const input = rawInput as Record<string, unknown>;
    const validationError = this.validate(tool, input);
    if (validationError) {
      return { ok: false, output: "", error: validationError };
    }

    try {
      const result = await tool.execute(input, ctx);
      return {
        ok: result.ok,
        output: truncateOutput(result.output, ctx.maxChars),
        ...(result.error ? { error: result.error } : {}),
      };
    } catch (error) {
      return {
        ok: false,
        output: "",
        error: `tool ${name} threw: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  private validate(tool: ToolDefinition, input: Record<string, unknown>): string | undefined {
    // 透传工具(MCP)的参数由远端校验,本地只保证入参是对象(在 execute 入口已检查)
    if (tool.passthrough) return undefined;

    for (const [key, spec] of Object.entries(tool.parameters)) {
      const value = input[key];
      if (value === undefined) {
        if (isRequired(spec)) return `missing required parameter: ${key}`;
        continue;
      }
      if (!TYPE_CHECK[spec.type](value)) {
        return `parameter ${key} expects ${spec.type}, got: ${typeof value}`;
      }
      if (spec.enum && !spec.enum.includes(value as string | number)) {
        return `parameter ${key} must be one of ${spec.enum.join(", ")}`;
      }
    }
    const known = new Set(Object.keys(tool.parameters));
    const unknownKeys = Object.keys(input).filter((key) => !known.has(key));
    if (unknownKeys.length > 0) {
      return `unknown parameter(s): ${unknownKeys.join(", ")}`;
    }
    return undefined;
  }
}
