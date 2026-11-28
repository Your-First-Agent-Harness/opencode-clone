import path from "node:path";
import { runAgentLoop } from "./agent";
import { parseArgs } from "./cli/parse-args";
import { createCliEventRenderer } from "./cli/tui";
import { runRepl } from "./cli/repl";
import { loadConfig, redactConfig } from "./config";
import { JsonlTraceSink, nullTrace, tracePathFor, type TraceSink } from "./observability";
import { createCliPrompter, fixedPrompter, PermissionPolicy } from "./permission";
import { ProviderError, resolveProfile } from "./provider";
import { SessionApp, SessionStore } from "./session";
import { createBuiltinTools, ToolRegistry } from "./tool";

const BANNER = "harness-ts v0.0.1 — clean-room agent harness";

function buildRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  for (const tool of createBuiltinTools()) registry.register(tool);
  return registry;
}

function buildPolicy(autoApprove: boolean): PermissionPolicy {
  const config = loadConfig();
  return new PermissionPolicy({
    rules: config.permission.rules,
    prompter: autoApprove
      ? fixedPrompter("allow")
      : createCliPrompter({ input: process.stdin, output: process.stdout }),
  });
}

function defaultStore(): SessionStore {
  return new SessionStore(path.join(process.cwd(), ".harness-ts", "sessions"));
}

function createTrace(debug: boolean): TraceSink {
  return debug ? new JsonlTraceSink(tracePathFor(process.cwd())) : nullTrace;
}

function selectedConfig(profileId?: string) {
  const config = loadConfig();
  if (!profileId) return config;
  return { ...config, provider: resolveProfile(config.profiles.profiles, profileId, config.provider).provider };
}

/** 一次性任务:不持久化,沿用 D8-D10 的 run 子命令 */
async function runAgent(prompt: string, autoApprove: boolean, debug: boolean, profileId?: string): Promise<number> {
  if (!prompt) {
    console.error("usage: harness-ts run <prompt>");
    return 1;
  }
  const config = selectedConfig(profileId);
  const controller = new AbortController();
  const onSigint = (): void => controller.abort();
  process.on("SIGINT", onSigint);
  const renderer = createCliEventRenderer(process.stdout);
  const trace = createTrace(debug);

  try {
    const result = await runAgentLoop({
      provider: config.provider,
      registry: buildRegistry(),
      policy: buildPolicy(autoApprove),
      prompt,
      cwd: process.cwd(),
      maxChars: config.toolOutput.maxChars,
      maxSteps: config.agent.maxSteps,
      signal: controller.signal,
      onEvent: renderer.onEvent,
      trace,
    });
    process.stdout.write(`\n[stop: ${result.stopReason}]\n`);
    return result.stopReason === "cancelled" || result.stopReason === "finished" ? 0 : 2;
  } catch (error) {
    reportNetworkError(error);
    return 1;
  } finally {
    renderer.dispose();
    await trace.flush();
    process.removeListener("SIGINT", onSigint);
  }
}

/** 持久化会话 REPL:new 与 resume 共用 */
async function runSession(mode: "new" | "resume", sessionId?: string, debug = false, profileId?: string): Promise<number> {
  const config = selectedConfig(profileId);
  const store = defaultStore();
  const renderer = createCliEventRenderer(process.stdout);
  const trace = createTrace(debug);
  const app = new SessionApp({
    config,
    registry: buildRegistry(),
    store,
    policy: buildPolicy(false),
    cwd: process.cwd(),
    onEvent: renderer.onEvent,
    trace,
  });

  try {
    const id = mode === "new" ? await app.start() : await app.resume(sessionId ?? "");
    console.log(`[session ${id}] type tasks, /exit to quit`);
    const turns = await runRepl({
      input: process.stdin,
      output: process.stdout,
      runTurn: (prompt) => app.turn(prompt),
    });
    console.log(`[session ${id}] ended after ${turns} turn(s); history: .harness-ts/sessions/${id}`);
    return 0;
  } catch (error) {
    reportNetworkError(error);
    return 1;
  } finally {
    renderer.dispose();
    await trace.flush();
  }
}

async function listSessions(): Promise<number> {
  const metas = await defaultStore().listSessions();
  if (metas.length === 0) {
    console.log("no sessions yet; start one with: harness-ts new");
    return 0;
  }
  for (const meta of metas) {
    const date = new Date(meta.updatedAt).toISOString();
    console.log(`${meta.id}  msgs=${meta.messageCount}  model=${meta.model}  updated=${date}`);
  }
  return 0;
}

function reportNetworkError(error: unknown): void {
  if (error instanceof ProviderError) {
    console.error(`\nprovider error (HTTP ${error.status}); check HARNESS_* env vars`);
    return;
  }
  console.error(
    `\nerror: ${error instanceof Error ? error.message : String(error)}`,
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  switch (args.command) {
    case "hello":
      console.log(`${BANNER}\nhello from harness-ts`);
      break;
    case "config":
      console.log(JSON.stringify(redactConfig(loadConfig()), null, 2));
      break;
    case "chat": {
      const { streamChat } = await import("./provider");
      const config = selectedConfig(typeof args.flags.profile === "string" ? args.flags.profile : undefined);
      try {
        for await (const chunk of streamChat(config.provider, [
          { role: "user", content: args.positional.join(" ") },
        ])) {
          if (chunk.type === "text-delta") process.stdout.write(chunk.text);
          if (chunk.type === "done") process.stdout.write("\n");
        }
        process.exitCode = 0;
      } catch (error) {
        reportNetworkError(error);
        process.exitCode = 1;
      }
      break;
    }
    case "run":
      process.exitCode = await runAgent(
        args.positional.join(" "),
        args.flags.yes === true,
        args.flags.debug === true,
        typeof args.flags.profile === "string" ? args.flags.profile : undefined,
      );
      break;
    case "new":
      process.exitCode = await runSession("new", undefined, args.flags.debug === true, typeof args.flags.profile === "string" ? args.flags.profile : undefined);
      break;
    case "resume":
      process.exitCode = await runSession("resume", args.positional[0], args.flags.debug === true, typeof args.flags.profile === "string" ? args.flags.profile : undefined);
      break;
    case "sessions":
      process.exitCode = await listSessions();
      break;
    default:
      console.error(`unknown command: ${args.command}`);
      console.error(
        "available: hello | config | chat <prompt> | run <prompt> [--debug] | new [--debug] | resume <id> [--debug] | sessions",
      );
      process.exitCode = 1;
  }
}

main();
