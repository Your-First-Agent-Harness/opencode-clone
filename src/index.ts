import { runAgentLoop } from "./agent";
import { parseArgs } from "./cli/parse-args";
import { createConsoleRenderer } from "./cli/render";
import { loadConfig, redactConfig } from "./config";
import { createCliPrompter, fixedPrompter, PermissionPolicy } from "./permission";
import { ProviderError } from "./provider";
import { createBuiltinTools, ToolRegistry } from "./tool";

const BANNER = "harness-ts v0.0.1 — clean-room agent harness";

async function runAgent(prompt: string, autoApprove: boolean): Promise<number> {
  if (!prompt) {
    console.error("usage: harness-ts run <prompt>");
    return 1;
  }

  const config = loadConfig();
  const registry = new ToolRegistry();
  for (const tool of createBuiltinTools()) registry.register(tool);

  const controller = new AbortController();
  const onSigint = (): void => controller.abort();
  process.on("SIGINT", onSigint);

  // 规则优先;无规则命中时默认 ask:TTY 交互询问,--yes 固定放行,管道下无输入则安全拒绝
  const policy = new PermissionPolicy({
    rules: config.permission.rules,
    prompter: autoApprove
      ? fixedPrompter("allow")
      : createCliPrompter({ input: process.stdin, output: process.stdout }),
  });

  try {
    const result = await runAgentLoop({
      provider: config.provider,
      registry,
      policy,
      prompt,
      cwd: process.cwd(),
      maxChars: config.toolOutput.maxChars,
      maxSteps: config.agent.maxSteps,
      signal: controller.signal,
      onEvent: createConsoleRenderer(process.stdout),
    });
    process.stdout.write(`\n[stop: ${result.stopReason}]\n`);
    // 用户主动取消视为正常退出,区别于工具/提供商故障
    return result.stopReason === "cancelled" ? 0 : result.stopReason === "max-steps" ? 2 : 0;
  } catch (error) {
    if (error instanceof ProviderError) {
      console.error(`\nprovider error (HTTP ${error.status}); check HARNESS_* env vars`);
      return 1;
    }
    console.error(
      `\nnetwork error: ${error instanceof Error ? error.message : String(error)}; ` +
        "check HARNESS_BASE_URL and that the endpoint is reachable",
    );
    return 1;
  } finally {
    process.removeListener("SIGINT", onSigint);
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
    case "chat": {
      // 无工具的单轮流式对话(D3 能力保留)
      const { streamChat } = await import("./provider");
      const config = loadConfig();
      try {
        for await (const chunk of streamChat(config.provider, [
          { role: "user", content: args.positional.join(" ") },
        ])) {
          if (chunk.type === "text-delta") process.stdout.write(chunk.text);
          if (chunk.type === "done") process.stdout.write("\n");
        }
        process.exitCode = 0;
      } catch (error) {
        console.error(
          `\nnetwork error: ${error instanceof Error ? error.message : String(error)}`,
        );
        process.exitCode = 1;
      }
      break;
    }
    case "run":
      process.exitCode = await runAgent(
        args.positional.join(" "),
        args.flags.yes === true,
      );
      break;
    default:
      console.error(`unknown command: ${args.command}`);
      console.error("available: hello | config | chat <prompt> | run <prompt>");
      process.exitCode = 1;
  }
}

main();
