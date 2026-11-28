import { bashTool } from "./bash";
import { editTool } from "./edit";
import { readTool } from "./read";
import type { ToolDefinition } from "../types";

/** MVP 内置工具集;D16 并入 MCP 工具 */
export function createBuiltinTools(): ToolDefinition[] {
  return [readTool, bashTool, editTool];
}

export { bashTool } from "./bash";
export { editTool } from "./edit";
export { readTool } from "./read";
