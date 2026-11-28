/**
 * bash 工具(D6 建立,D18 加固):在工作目录下经 /bin/sh 执行命令。
 *
 * 加固点:
 * - 进程树清理:超时/取消时在 TS 侧用 pgrep 递归枚举 sh 的全部后代,
 *   先 SIGTERM 整棵树、宽限后对幸存者补 SIGKILL,修复 D6 已知的孙进程
 *   孤儿缺口。不依赖 shell 作业控制:`set -m` 在无控制终端的 spawn
 *   环境下会静默失败,shell trap 方案无法稳定覆盖后台/嵌套进程树
 * - 每次调用独立 spawn + 固定 cwd,命令内 cd 不会逃逸到后续调用
 * - 非零退出:ok:false 但保留 stdout/stderr,供模型自我纠正
 * - 超时/取消也返回终止前已产生的部分输出,便于排查与测试断言
 */

import type { ToolDefinition, ToolResult } from "../types";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
/** SIGTERM 后等待进程自行退出的宽限时间,超时才 SIGKILL */
const KILL_GRACE_MS = 1000;
/** 后代枚举的收敛轮数,兜住枚举期间新 fork 出的子进程 */
const DESCENDANT_ROUNDS = 3;

/** 查询 pid 的直接子进程(macOS 自带 pgrep,无结果时退出码非零属正常) */
async function directChildren(pid: number): Promise<number[]> {
  const proc = Bun.spawn(["pgrep", "-P", String(pid)], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const text = await new Response(proc.stdout).text();
  await proc.exited.catch(() => {});
  return text
    .split(/\s+/)
    .map(Number)
    .filter((candidate) => Number.isInteger(candidate) && candidate > 0);
}

/**
 * 广度优先收集 rootPid 的全部后代 pid。多轮扫描直到没有新节点,
 * 上限 DESCENDANT_ROUNDS 轮,避免与持续 fork 的进程无限纠缠。
 */
async function collectDescendants(rootPid: number): Promise<number[]> {
  const found = new Set<number>();
  let frontier = [rootPid];
  for (let round = 0; round < DESCENDANT_ROUNDS && frontier.length > 0; round++) {
    const nextFrontier: number[] = [];
    for (const pid of frontier) {
      for (const child of await directChildren(pid)) {
        if (!found.has(child)) {
          found.add(child);
          nextFrontier.push(child);
        }
      }
    }
    frontier = nextFrontier;
  }
  return [...found];
}

/** 发信号并吞掉 ESRCH(进程已退出的预期竞态;Bun 1.1.18 只给 errno 3,不填 code) */
function signalQuiet(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { errno?: number };
    if (e.code === "ESRCH" || e.errno === 3) return;
    throw error;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

    /**
     * 终止整棵进程树:先枚举后代(父进程死后子进程会被 init 收养,
     * pgrep -P 就查不到了),再对 sh 与全部后代同批 SIGTERM;
     * 宽限后仍存活的逐个补 SIGKILL。只作用于本工具 spawn 的子树,
     * 绝不触碰测试 runner 所在的进程组。
     */
    const terminate = async (): Promise<void> => {
      const descendants = await collectDescendants(proc.pid);
      signalQuiet(proc.pid, "SIGTERM");
      for (const pid of descendants) signalQuiet(pid, "SIGTERM");

      await sleep(KILL_GRACE_MS);

      const staleChildren = await collectDescendants(proc.pid).catch(() => [] as number[]);
      for (const pid of [...descendants, ...staleChildren]) signalQuiet(pid, "SIGKILL");
      signalQuiet(proc.pid, "SIGKILL");
    };

    const timer = setTimeout(() => {
      timedOut = true;
      void terminate();
    }, timeoutMs);
    const onCancel = (): void => {
      cancelled = true;
      void terminate();
    };
    ctx.signal?.addEventListener("abort", onCancel, { once: true });

    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);

      if (timedOut) {
        return {
          ok: false,
          output: formatOutput(stdout, stderr, null),
          error: `command timed out after ${timeoutMs}ms: ${command}`,
        };
      }
      if (cancelled) {
        return {
          ok: false,
          output: formatOutput(stdout, stderr, null),
          error: `command cancelled: ${command}`,
        };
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
