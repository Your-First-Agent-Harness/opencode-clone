/**
 * 终端交互式权限询问(D10)。
 * D12 的 REPL 会把它接到 runAgentLoop;当前先提供可测试的纯函数构造器。
 */

import readline from "node:readline";
import type { PermissionPrompter, PermissionRequest } from "./policy";

export function describeRequest(request: PermissionRequest): string {
  if (request.tool === "bash") {
    return `run shell command: ${String(request.input.command ?? "")}`;
  }
  if (typeof request.input.filePath === "string") {
    return `${request.tool} on file: ${request.input.filePath}`;
  }
  return `use tool: ${request.tool}`;
}

/** 基于 readline 的 CLI 询问器;输入 y/yes 放行,其余拒绝 */
export function createCliPrompter(io: {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
}): PermissionPrompter {
  const rl = readline.createInterface({ input: io.input, output: io.output });
  const question = (text: string): Promise<string> =>
    new Promise((resolve) => rl.question(text, (answer) => resolve(answer)));

  return async (request: PermissionRequest) => {
    const answer = (await question(`\nPermission required to ${describeRequest(request)}\nAllow? [y/N] `))
      .trim()
      .toLowerCase();
    return answer === "y" || answer === "yes" ? "allow" : "deny";
  };
}

/** 测试/无头模式的固定回答询问器 */
export function fixedPrompter(verdict: "allow" | "deny"): PermissionPrompter {
  return async () => verdict;
}
