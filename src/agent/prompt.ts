/**
 * System prompt 装配(D17)。
 *
 * 把运行环境(cwd、平台、git 分支)与工具清单组装成确定性的系统提示。
 * git 信息通过可注入的 runner 获取,非 git 目录静默省略,保证离线与单测稳定。
 */

import type { OpenAiToolSpec } from "../tool/types";

export interface PromptEnvironment {
  cwd: string;
  platform: string;
  /** ISO 时间字符串;测试注入固定值 */
  now: string;
  gitBranch?: string;
}

export interface PromptOptions {
  env: PromptEnvironment;
  tools: OpenAiToolSpec[];
}

export function buildSystemPrompt(options: PromptOptions): string {
  const { env, tools } = options;

  const lines: string[] = [
    "You are harness-ts, an autonomous coding agent operating inside a terminal.",
    "",
    "## Environment",
    `- working directory: ${env.cwd}`,
    `- platform: ${env.platform}`,
    `- current time: ${env.now}`,
  ];
  if (env.gitBranch) lines.push(`- git branch: ${env.gitBranch}`);

  lines.push("", "## Available tools");
  if (tools.length === 0) {
    lines.push("- (no tools registered; answer conversationally)");
  } else {
    for (const tool of tools) {
      lines.push(`- ${tool.function.name}: ${tool.function.description}`);
    }
  }

  lines.push(
    "",
    "## Operating rules",
    "- Prefer calling a tool over guessing facts about files or command output.",
    "- When a tool fails, read the error, adjust your approach, and try again rather than repeating the same call.",
    "- Report what you changed and any remaining uncertainty when the task is done.",
  );

  return lines.join("\n");
}

/** git runner 抽象:返回当前分支名,非 git 目录或失败时返回 undefined */
export type GitRunner = (cwd: string) => Promise<string | undefined>;

export const defaultGitRunner: GitRunner = async (cwd) => {
  try {
    const proc = Bun.spawn(["git", "rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      stdout: "pipe",
      stderr: "ignore",
    });
    const exitCode = await proc.exited;
    if (exitCode !== 0) return undefined;
    const branch = (await new Response(proc.stdout).text()).trim();
    return branch === "" || branch === "HEAD" ? undefined : branch;
  } catch {
    return undefined;
  }
};

export async function collectEnvironment(
  cwd: string,
  options: { now?: Date; gitRunner?: GitRunner } = {},
): Promise<PromptEnvironment> {
  const gitRunner = options.gitRunner ?? defaultGitRunner;
  const gitBranch = await gitRunner(cwd);
  return {
    cwd,
    platform: process.platform,
    now: (options.now ?? new Date()).toISOString(),
    ...(gitBranch ? { gitBranch } : {}),
  };
}
