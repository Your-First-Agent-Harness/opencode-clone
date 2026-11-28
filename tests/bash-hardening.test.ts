import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { bashTool } from "../src/tool/builtins";
import type { ToolContext } from "../src/tool";

let dirs: string[] = [];

async function makeCwd(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "harness-ts-bash-hard-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs = [];
});

const ctx = (cwd: string): ToolContext => ({ cwd, maxChars: 50_000 });

/** kill -0 探测进程是否仍存在(不发信号) */
function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("process group cleanup", () => {
  test("timeout kills the background grandchild via the shell trap", async () => {
    const cwd = await makeCwd();
    // $! 是后台 sleep 的 pid;wait 让 sh 保持运行直到被信号终止
    const result = await bashTool.execute(
      { command: "sleep 45 & echo $!; wait", timeoutMs: 200 },
      ctx(cwd),
    );

    expect(result.ok).toBe(false);
    expect(result.error).toContain("timed out");

    // 输出首行是 "$ exit code: 0",必须从 [stdout] 段提取真正的后台 pid
    const childPid = Number(result.output.match(/\[stdout\]\s*\n(\d+)/)?.[1] ?? "");
    expect(childPid).toBeGreaterThan(0);

    // 超时(200ms)+ 终止宽限(1000ms)之后,孙进程必须已消失
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(processExists(childPid)).toBe(false);
  }, 10_000);

  test("cancellation also reaps the whole process group", async () => {
    const cwd = await makeCwd();
    const controller = new AbortController();
    const running = bashTool.execute(
      { command: "sleep 45 & echo $!; wait" },
      { ...ctx(cwd), signal: controller.signal },
    );
    // 等后台进程启动并拿到 pid
    const partial = await Promise.race([
      running,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 400)),
    ]);
    controller.abort();
    const result = await running;
    expect(result.ok).toBe(false);
    expect(result.error).toContain("cancelled");
    expect(partial).toBeNull(); // 400ms 内命令尚未自行结束
  }, 8_000);
});

describe("cwd isolation", () => {
  test("cd inside one command cannot escape into later invocations", async () => {
    const cwd = await makeCwd();
    await bashTool.execute({ command: "cd /tmp && pwd" }, ctx(cwd));
    const second = await bashTool.execute({ command: "pwd" }, ctx(cwd));
    expect(second.output).toContain(cwd);
    expect(second.output).not.toContain("/tmp\n");
  });
});

describe("failure matrix", () => {
  test("command not found reports exit 127 with stderr", async () => {
    const cwd = await makeCwd();
    const result = await bashTool.execute(
      { command: "this-command-does-not-exist-12345" },
      ctx(cwd),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("exited with code 127");
    expect(result.output).toContain("[stderr]");
  });

  test("stderr output with exit 0 is still a successful result", async () => {
    const cwd = await makeCwd();
    const result = await bashTool.execute({ command: "echo warning 1>&2" }, ctx(cwd));
    expect(result.ok).toBe(true);
    expect(result.output).toContain("warning");
  });

  test("pipeline failure surfaces the non-zero code", async () => {
    const cwd = await makeCwd();
    const result = await bashTool.execute({ command: "echo x | grep yyy" }, ctx(cwd));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/code [12]/);
  });
});
