/**
 * 最小 REPL(D12):按行读取任务,交给 SessionApp 执行,支持 /exit 与 EOF 退出。
 * 输入输出流可注入,测试用内存流脚本化驱动,不依赖真实终端。
 *
 * 实现注记:用 readline 的 async iterator 而非 question()——Bun 1.1.x 的
 * question 在输入流结束时会 reject 并丢弃已缓冲的行,iterator 会先排空缓冲。
 */

import * as readline from "node:readline";

export interface ReplDeps {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
  runTurn: (prompt: string) => Promise<unknown>;
}

export async function runRepl(deps: ReplDeps): Promise<number> {
  const rl = readline.createInterface({
    input: deps.input,
    output: deps.output,
    terminal: false,
  });
  let turns = 0;

  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (trimmed === "/exit" || trimmed === "/quit") break;

    await deps.runTurn(trimmed);
    turns++;
  }
  rl.close();
  return turns;
}
