/**
 * edit 工具(D7):精确字符串替换。
 * 安全约束:oldString 必须在文件中唯一匹配——零匹配或多匹配都失败,
 * 迫使模型给出更具体的上下文,避免静默误改。写入走临时文件 + rename 原子替换。
 */

import fs from "node:fs/promises";
import { resolveSecureWithin } from "../paths";
import { atomicWrite } from "../../util/fs";
import type { ToolDefinition } from "../types";

function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count++;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

export const editTool: ToolDefinition = {
  name: "edit",
  description:
    "Replace an exact, unique string in a text file. oldString must occur exactly once; include more surrounding context if it matches multiple places.",
  parameters: {
    filePath: { type: "string", description: "Absolute or cwd-relative path to the file" },
    oldString: { type: "string", description: "Exact text to replace (must be unique in the file)" },
    newString: { type: "string", description: "Replacement text" },
  },
  async execute(input, ctx) {
    const filePath = String(input.filePath);
    const oldString = String(input.oldString);
    const newString = String(input.newString);
    let target: string;
    try {
      target = await resolveSecureWithin(ctx.cwd, filePath);
    } catch (error) {
      return { ok: false, output: "", error: error instanceof Error ? error.message : String(error) };
    }

    if (oldString === newString) {
      return { ok: false, output: "", error: "oldString and newString are identical; nothing to change" };
    }

    let original: string;
    try {
      original = await fs.readFile(target, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        return { ok: false, output: "", error: `file not found: ${filePath}` };
      }
      if (code === "EISDIR") {
        return { ok: false, output: "", error: `path is a directory: ${filePath}` };
      }
      throw error;
    }

    const matches = countOccurrences(original, oldString);
    if (matches === 0) {
      return {
        ok: false,
        output: "",
        error: `oldString not found in ${filePath}; re-read the file to get exact text`,
      };
    }
    if (matches > 1) {
      return {
        ok: false,
        output: "",
        error: `oldString matches ${matches} places in ${filePath}; add more surrounding context to make it unique`,
      };
    }

    const updated = original.replace(oldString, newString);
    await atomicWrite(target, updated);

    return {
      ok: true,
      output: `edited ${filePath}: replaced 1 occurrence (${oldString.length} -> ${newString.length} chars)`,
    };
  },
};
