/**
 * read 工具(D6):读取工作目录内的文本文件。
 * 截断不在本工具处理,由 ToolRegistry 按 maxChars 统一执行。
 */

import fs from "node:fs/promises";
import { resolveSecureWithin } from "../paths";
import type { ToolDefinition } from "../types";

export const readTool: ToolDefinition = {
  name: "read",
  description:
    "Read a UTF-8 text file from the working directory. Relative paths resolve from the current working directory.",
  parameters: {
    filePath: { type: "string", description: "Absolute or cwd-relative path to the file" },
  },
  async execute(input, ctx) {
    let target: string;
    try {
      target = await resolveSecureWithin(ctx.cwd, String(input.filePath));
    } catch (error) {
      return { ok: false, output: "", error: error instanceof Error ? error.message : String(error) };
    }
    try {
      const stat = await fs.stat(target);
      if (stat.isDirectory()) {
        return { ok: false, output: "", error: `path is a directory, not a file: ${input.filePath}` };
      }
      const content = await fs.readFile(target, "utf8");
      return { ok: true, output: content };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        return { ok: false, output: "", error: `file not found: ${input.filePath}` };
      }
      throw error;
    }
  },
};
