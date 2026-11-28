import { createInterface } from "node:readline";

process.stdout.write("diagnostic: starting\n");
const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  try {
    const request = JSON.parse(line) as { id?: number; method?: string };
    if (request.method === "initialize") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { protocolVersion: "2025-06-18", serverInfo: { name: "noisy-mcp", version: "1" } } }) + "\n");
    }
  } catch {}
});
