import { parseArgs } from "./cli/parse-args";
import { loadConfig, redactConfig } from "./config";
import { ProviderError, streamChat } from "./provider";
import type { ChatMessage } from "./provider";

const BANNER = "harness-ts v0.0.1 — clean-room agent harness";

async function runChat(prompt: string): Promise<number> {
  if (!prompt) {
    console.error("usage: harness-ts chat <prompt>");
    return 1;
  }
  const config = loadConfig();
  const messages: ChatMessage[] = [{ role: "user", content: prompt }];
  try {
    for await (const chunk of streamChat(config.provider, messages)) {
      if (chunk.type === "text-delta") process.stdout.write(chunk.text);
      if (chunk.type === "done") process.stdout.write("\n");
    }
    return 0;
  } catch (error) {
    if (error instanceof ProviderError) {
      console.error(`\nprovider error (HTTP ${error.status}); check HARNESS_* env vars`);
      return 1;
    }
    // 连接拒绝/DNS 失败等网络层错误:给出可操作提示而非原始堆栈
    console.error(
      `\nnetwork error: ${error instanceof Error ? error.message : String(error)}; ` +
        "check HARNESS_BASE_URL and that the endpoint is reachable",
    );
    return 1;
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  switch (args.command) {
    case "hello":
      console.log(`${BANNER}\nhello from harness-ts`);
      break;
    case "config":
      // 统一出口只打印脱敏视图:key 仅显示是否已配置
      console.log(JSON.stringify(redactConfig(loadConfig()), null, 2));
      break;
    case "chat":
      process.exitCode = await runChat(args.positional.join(" "));
      break;
    default:
      console.error(`unknown command: ${args.command}`);
      console.error("available: hello | config | chat <prompt>");
      process.exitCode = 1;
  }
}

main();
