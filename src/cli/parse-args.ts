/**
 * 最小参数解析器(Day 1 骨架)。
 * 设计参考上游 CLI 的子命令形态,但为独立净室实现:D2 起扩展 flag 与配置加载。
 *
 * 约定:VALUE_FLAGS 中列出的 flag 消费下一个 token 作为值;其余 flag 为布尔。
 * 也支持 --flag=value 内联写法。
 */
export interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

const VALUE_FLAGS = new Set(["task-file", "workdir", "model", "base-url", "profile"]);

export function parseArgs(argv: string[]): ParsedArgs {
  const [command = "hello", ...rest] = argv;
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }

    const body = token.slice(2);
    const eq = body.indexOf("=");
    if (eq !== -1) {
      flags[body.slice(0, eq)] = body.slice(eq + 1);
      continue;
    }

    if (VALUE_FLAGS.has(body)) {
      const next = rest[i + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new Error(`flag --${body} requires a value`);
      }
      flags[body] = next;
      i++;
    } else {
      flags[body] = true;
    }
  }

  return { command, positional, flags };
}
