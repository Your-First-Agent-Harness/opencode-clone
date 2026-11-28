/**
 * MCP → ToolRegistry 适配(D16)。
 *
 * MCP 工具的 inputSchema 是任意 JSON Schema,无法映射到本地 ParamSpec,
 * 因此适配工具以 passthrough 模式注册:参数原样转发,校验责任在 MCP server。
 * 工具结果把 MCP content 文本块拼回 ToolResult,isError 映射为 ok:false。
 */

import type { McpClient } from "./client";
import type { McpToolInfo } from "./protocol";
import type { ToolDefinition, ToolRegistry, ToolResult } from "../tool";

export function mcpToolToDefinition(client: McpClient, info: McpToolInfo): ToolDefinition {
  return {
    name: info.name,
    description: info.description ?? `MCP tool: ${info.name}`,
    parameters: {},
    passthrough: true,
    async execute(input): Promise<ToolResult> {
      const result = await client.callTool(info.name, input);
      const output = result.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");
      if (result.isError) {
        return { ok: false, output, error: `mcp tool ${info.name} returned an error` };
      }
      return { ok: true, output };
    },
  };
}

/** 拉取 MCP server 的全部工具并注册;返回注册数量,重名由 registry 抛错 */
export async function registerMcpTools(
  registry: ToolRegistry,
  client: McpClient,
): Promise<number> {
  const tools = await client.listTools();
  for (const info of tools) {
    registry.register(mcpToolToDefinition(client, info));
  }
  return tools.length;
}
