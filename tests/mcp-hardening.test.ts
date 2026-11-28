import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { McpClient, StdioTransport } from "../src/mcp";

const transports: StdioTransport[] = [];
afterEach(async () => { await Promise.all(transports.splice(0).map((transport) => transport.close())); });

describe("MCP transport hardening", () => {
  test("server crash rejects pending request and does not hang", async () => {
    const transport = new StdioTransport({ command: "bun", args: ["-e", "process.exit(17)"], timeoutMs: 5000 });
    transports.push(transport);
    await transport.start();
    await expect(transport.request(1, "tools/list")).rejects.toThrow(/exited|closed/);
  });

  test("cancel signal terminates an idle server and rejects requests", async () => {
    const controller = new AbortController();
    const transport = new StdioTransport({ command: "bun", args: ["-e", "setInterval(() => {}, 1000000)"], signal: controller.signal, timeoutMs: 5000 });
    transports.push(transport);
    await transport.start();
    const pending = transport.request(1, "tools/list");
    controller.abort();
    await expect(pending).rejects.toThrow(/closed|exited/);
  });

  test("protocol noise on stdout is ignored and valid handshake still works", async () => {
    const noisy = path.join(import.meta.dir, "fixtures", "noisy-mcp-server.ts");
    const transport = new StdioTransport({ command: "bun", args: ["run", noisy], timeoutMs: 2000 });
    transports.push(transport);
    await transport.start();
    const info = await new McpClient(transport).initialize();
    expect(info.name).toBe("noisy-mcp");
  });
});
