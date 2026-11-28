import { parseArgs } from "./cli/parse-args";
import { loadProviderConfig } from "./provider/types";

const BANNER = "harness-ts v0.0.1 — clean-room agent harness (Day 1 skeleton)";

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  switch (args.command) {
    case "hello":
      console.log(`${BANNER}\nhello from harness-ts`);
      break;
    case "config":
      // 脱敏输出:key 只显示是否存在,D21 的 debug trace 同样遵守此规则
      const cfg = loadProviderConfig();
      console.log(
        JSON.stringify(
          {
            baseUrl: cfg.baseUrl,
            model: cfg.model,
            apiKeyConfigured: cfg.apiKey.length > 0,
          },
          null,
          2,
        ),
      );
      break;
    default:
      console.error(`unknown command: ${args.command}`);
      console.error("available: hello | config");
      process.exitCode = 1;
  }
}

main();
