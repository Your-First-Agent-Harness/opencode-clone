/**
 * 测试用 MCP server 夹具:NDJSON over stdio 的最小实现。
 * 仅被测试进程 spawn,不参与生产代码。
 */

interface WireMessage {
  jsonrpc: string;
  id?: number;
  method: string;
  params?: unknown;
}

function send(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

const buffer = "";
let pending = buffer;

process.stdin.on("data", (chunk: Buffer) => {
  pending += chunk.toString("utf8");
  let newline: number;
  while ((newline = pending.indexOf("\n")) !== -1) {
    const line = pending.slice(0, newline).trim();
    pending = pending.slice(newline + 1);
    if (!line) continue;

    let message: WireMessage;
    try {
      message = JSON.parse(line) as WireMessage;
    } catch {
      continue;
    }

    switch (message.method) {
      case "initialize":
        send({
          jsonrpc: "2.0",
          id: message.id,
          result: {
            protocolVersion: "2025-06-18",
            serverInfo: { name: "mock-mcp", version: "1.0.0" },
            capabilities: { tools: {} },
          },
        });
        break;
      case "notifications/initialized":
        break; // 通知无响应
      case "tools/list":
        send({
          jsonrpc: "2.0",
          id: message.id,
          result: {
            tools: [
              {
                name: "echo",
                description: "echoes arguments back",
                inputSchema: {
                  type: "object",
                  properties: { text: { type: "string" } },
                  required: ["text"],
                },
              },
            ],
          },
        });
        break;
      case "tools/call": {
        const params = message.params as { name: string; arguments: Record<string, unknown> };
        if (params.name !== "echo") {
          send({
            jsonrpc: "2.0",
            id: message.id,
            result: { content: [{ type: "text", text: `unknown tool: ${params.name}` }], isError: true },
          });
          break;
        }
        send({
          jsonrpc: "2.0",
          id: message.id,
          result: {
            content: [{ type: "text", text: `echo:${String(params.arguments.text)}` }],
            isError: false,
          },
        });
        break;
      }
      default:
        send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: `method not found: ${message.method}` },
        });
    }
  }
});
