/**
 * stdio JSON-RPC 传输(D15)。
 *
 * 帧格式:每行一个 JSON 对象(NDJSON),与 MCP stdio 传输的常见实现兼容。
 * 子进程 stdout 按行解析,响应按 id 匹配 pending 请求;stderr 收集用于错误诊断。
 * 超时或进程退出时拒绝所有未完成请求,避免调用方永久挂起。
 */

import type { JsonRpcResponse } from "./protocol";
import { JSONRPC_VERSION } from "./protocol";
import { McpTransportError } from "./transport";

export interface StdioTransportOptions {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  timeoutMs?: number;
}

interface Pending {
  resolve: (response: JsonRpcResponse) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class StdioTransport {
  private proc?: Bun.Subprocess;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  private buffer = "";
  private stderrLog = "";
  private exited = false;

  constructor(private readonly options: StdioTransportOptions) {}

  async start(): Promise<void> {
    this.proc = Bun.spawn([this.options.command, ...(this.options.args ?? [])], {
      cwd: this.options.cwd ?? process.cwd(),
      env: { ...process.env, ...(this.options.env ?? {}) },
      stdout: "pipe",
      stderr: "pipe",
      stdin: "pipe",
    });
    this.readStdout();
    this.readStderr();
    this.proc.exited.then((code) => this.handleExit(code));
  }

  private async readStdout(): Promise<void> {
    const stdout = this.proc!.stdout as ReadableStream<Uint8Array>;
    const reader = new Response(stdout).body!.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      this.buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = this.buffer.indexOf("\n")) !== -1) {
        const line = this.buffer.slice(0, newline).trim();
        this.buffer = this.buffer.slice(newline + 1);
        if (line) this.handleLine(line);
      }
    }
  }

  private async readStderr(): Promise<void> {
    const stderr = this.proc!.stderr as ReadableStream<Uint8Array>;
    const text = await new Response(stderr).text();
    this.stderrLog = text;
  }

  private handleLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return; // 非协议行忽略,留给 D25 的容错测试验证
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { jsonrpc?: unknown }).jsonrpc === JSONRPC_VERSION &&
      typeof (parsed as { id?: unknown }).id === "number"
    ) {
      const response = parsed as JsonRpcResponse;
      const pending = this.pending.get(response.id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(response.id);
        pending.resolve(response);
      }
    }
  }

  private handleExit(code: number | null): void {
    if (this.exited) return;
    this.exited = true;
    const error = new McpTransportError(
      `mcp process exited (code=${code})${this.stderrLog ? `: ${this.stderrLog.slice(-300)}` : ""}`,
    );
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }

  async request(id: number, method: string, params?: unknown): Promise<JsonRpcResponse> {
    if (!this.proc || this.exited) throw new McpTransportError("transport is not running");
    return new Promise((resolve, reject) => {
      const timeoutMs = this.options.timeoutMs ?? 10_000;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new McpTransportError(`mcp request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: JSONRPC_VERSION, id, method, ...(params ? { params } : {}) });
    });
  }

  async notify(method: string, params?: unknown): Promise<void> {
    if (!this.proc || this.exited) throw new McpTransportError("transport is not running");
    this.write({ jsonrpc: JSONRPC_VERSION, method, ...(params ? { params } : {}) });
  }

  nextRequestId(): number {
    return ++this.nextId;
  }

  private write(payload: unknown): void {
    const stdin = this.proc!.stdin as Bun.FileSink;
    stdin.write(`${JSON.stringify(payload)}\n`);
  }

  async close(): Promise<void> {
    if (!this.proc || this.exited) return;
    this.proc.kill("SIGTERM");
    await this.proc.exited.catch(() => undefined);
  }
}
