import { parseArgs } from "./cli/parse-args";
import { loadConfig, redactConfig } from "./config";

const BANNER = "harness-ts v0.0.1 — clean-room agent harness";

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  switch (args.command) {
    case "hello":
      console.log(`${BANNER}\nhello from harness-ts`);
      break;
    case "config":
      // 统一出口只打印脱敏视图:key 仅显示是否已配置
      const config = loadConfig();
      console.log(JSON.stringify(redactConfig(config), null, 2));
      break;
    default:
      console.error(`unknown command: ${args.command}`);
      console.error("available: hello | config");
      process.exitCode = 1;
  }
}

main();
