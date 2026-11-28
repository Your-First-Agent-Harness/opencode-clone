/**
 * bash 工具(D6):在工作目录下经 /bin/sh 执行命令。
 * - 超时:定时器触发 proc.kill(SIGKILL),返回结构化超时错误
 * - 取消:ctx.signal(D9 主循环接入)触发 SIGTERM
 * - 非零退出:ok:false 但保留 stdout/stderr,供模型自我纠正
 * 已知缺口(D18 加固):sh 派生的孙进程在 kill 后可能短暂孤儿,届时引入进程组 kill
 */

import type { ToolDefinition, ToolResult } from "../types";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;

export const bashTool: ToolDefinition = {
  name: "bash",
  description:
    "Execute a shell command with /bin/sh in the working directory. Returns combined stdout/stderr and the exit code. A non-zero exit code is reported as a failed result.",
  parameters: {
    command: { type: "string", description: "The shell command line to execute" },
    timeoutMs: {
      type: "number",
      description: `Optional timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS})`,
      required: false,
    },
  },
  async execute(input, ctx) {
    const command = String(input.command);
    const requested = typeof input.timeoutMs === "number" ? input.timeoutMs : DEFAULT_TIMEOUT_MS;
    const timeoutMs = Math.min(Math.max(requested, 1), MAX_TIMEOUT_MS);

    const proc = Bun.spawn(["/bin/sh", "-c", command], {
      cwd: ctx.cwd,
      stdout: "pipe",
      stderr: "pipe",
    });

    let timedOut = false;
    let cancelled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill("SIGKILL");
    }, timeoutMs);
    const onCancel = (): void => {
      cancelled = true;
      proc.kill("SIGTERM");
    };
    ctx.signal?.addEventListener("abort", onCancel, { once: true });

    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);

      if (timedOut) {
        return { ok: false, output: "", error: `command timed out after ${timeoutMs}ms: ${command}` };
      }
      if (cancelled) {
        return { ok: false, output: "", error: `command cancelled: ${command}` };
      }

      const output = formatOutput(stdout, stderr, exitCode);
      if (exitCode === 0) {
        return { ok: true, output };
      }
      return {
        ok: false,
        output,
        error: `command exited with code ${exitCode}`,
      } satisfies ToolResult;
    } finally {
      clearTimeout(timer);
      ctx.signal?.removeEventListener("abort", onCancel);
    }
  },
};

function formatOutput(stdout: string, stderr: string, exitCode: number | null): string {
  const sections = [
    `$ exit code: ${exitCode ?? "killed"}`,
    stdout && `[stdout]\n${stdout}`,
    stderr && `[stderr]\n${stderr}`,
  ].filter(Boolean);
  return sections.join("\n");
}
