/** MCP stdio JSON-RPC 传输(D15/D25),支持超时、取消、进程退出与协议噪声容错。 */

import type { JsonRpcResponse } from "./protocol";
import { JSONRPC_VERSION } from "./protocol";
import { McpTransportError } from "./transport";

export interface StdioTransportOptions {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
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
  private stopping = false;

  constructor(private readonly options: StdioTransportOptions) {}

  async start(): Promise<void> {
    if (this.proc && !this.exited) return;
    this.proc = Bun.spawn([this.options.command, ...(this.options.args ?? [])], {
      cwd: this.options.cwd ?? process.cwd(), env: { ...process.env, ...(this.options.env ?? {}) },
      stdout: "pipe", stderr: "pipe", stdin: "pipe",
    });
    this.exited = false;
    this.readStdout();
    this.readStderr();
    this.proc.exited.then((code) => this.handleExit(code));
    if (this.options.signal) {
      if (this.options.signal.aborted) await this.close();
      else this.options.signal.addEventListener("abort", () => void this.close(), { once: true });
    }
  }

  private async readStdout(): Promise<void> {
    const reader = (this.proc!.stdout as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    try {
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
    } catch (error) {
      this.rejectPending(new McpTransportError(`mcp stdout read failed: ${String(error)}`));
    }
  }

  private async readStderr(): Promise<void> {
    try { this.stderrLog = await new Response(this.proc!.stderr as ReadableStream<Uint8Array>).text(); }
    catch { /* process shutdown race */ }
  }

  private handleLine(line: string): void {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (typeof parsed !== "object" || parsed === null || (parsed as { jsonrpc?: unknown }).jsonrpc !== JSONRPC_VERSION) return;
      const id = (parsed as { id?: unknown }).id;
      if (typeof id !== "number") return;
      const pending = this.pending.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(id);
      pending.resolve(parsed as JsonRpcResponse);
    } catch { /* non-JSON stdout is diagnostic noise, not a transport crash */ }
  }

  private rejectPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer); pending.reject(error); this.pending.delete(id);
    }
  }

  private handleExit(code: number | null): void {
    if (this.exited) return;
    this.exited = true;
    if (this.stopping) { this.rejectPending(new McpTransportError("mcp transport closed")); return; }
    this.rejectPending(new McpTransportError(`mcp process exited (code=${code})${this.stderrLog ? `: ${this.stderrLog.slice(-300)}` : ""}`));
  }

  async request(id: number, method: string, params?: unknown): Promise<JsonRpcResponse> {
    if (!this.proc || this.exited) throw new McpTransportError("transport is not running");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new McpTransportError(`mcp request timed out: ${method}`));
      }, this.options.timeoutMs ?? 10_000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.write({ jsonrpc: JSONRPC_VERSION, id, method, ...(params ? { params } : {}) }); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error as Error); }
    });
  }

  async notify(method: string, params?: unknown): Promise<void> {
    if (!this.proc || this.exited) throw new McpTransportError("transport is not running");
    this.write({ jsonrpc: JSONRPC_VERSION, method, ...(params ? { params } : {}) });
  }

  nextRequestId(): number { return ++this.nextId; }

  private write(payload: unknown): void {
    const stdin = this.proc!.stdin as Bun.FileSink;
    stdin.write(`${JSON.stringify(payload)}\n`);
  }

  async close(): Promise<void> {
    if (!this.proc || this.exited) return;
    this.stopping = true;
    this.proc.kill("SIGTERM");
    await this.proc.exited.catch(() => undefined);
  }
}
