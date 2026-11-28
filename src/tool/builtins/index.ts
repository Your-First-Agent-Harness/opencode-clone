import { bashTool } from "./bash";
import { readTool } from "./read";
import type { ToolDefinition } from "../types";

/** MVP 内置工具集;D7 加入 edit,D16 并入 MCP 工具 */
export function createBuiltinTools(): ToolDefinition[] {
  return [readTool, bashTool];
}

export { bashTool } from "./bash";
export { readTool } from "./read";
