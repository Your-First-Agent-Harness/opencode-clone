/**
 * Debug trace(D21):把脱敏后的请求/响应/重试事件按 JSONL 落文件。
 *
 * 安全约束:
 * - 任何出口字符串都经过 redactDeep:authorization/apiKey 字段整体替换,
 *   文本中的 Bearer 令牌与 sk- 形态密钥正则擦除(纵深防御,即便它们
 *   出现在 body 或错误文本里也不会落盘)
 * - trace 文件位于 .harness-ts/traces/(已 gitignore),不进仓库
 * - 写入串行化,避免并发条目交错;flush 供测试确定性等待
 */

import { appendFile, mkdirSync } from "node:fs";
import nodePath from "node:path";

export interface TraceEntry {
  ts?: string;
  type: string;
  [key: string]: unknown;
}

export interface TraceSink {
  readonly path: string;
  record(entry: TraceEntry): void;
  flush(): Promise<void>;
}

const BEARER_PATTERN = /(Bearer\s+)[A-Za-z0-9._-]+/gi;
const SECRET_KEY_PATTERN = /sk-[A-Za-z0-9._-]+/g;
const REDACTED = "[redacted]";
const SENSITIVE_HEADER = /^(authorization|api[-_]?key|x-api-key)$/i;

export function redactText(text: string): string {
  return text.replace(BEARER_PATTERN, `$1${REDACTED}`).replace(SECRET_KEY_PATTERN, REDACTED);
}

/** 递归擦除对象中的敏感字段与字符串密钥 */
export function redactDeep(value: unknown): unknown {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_HEADER.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = redactDeep(item);
      }
    }
    return out;
  }
  return value;
}

/** 头部映射单独走一条:键名大小写不敏感,值无论形态都脱敏 */
export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key] = SENSITIVE_HEADER.test(key) ? REDACTED : redactText(value);
  }
  return out;
}

export class JsonlTraceSink implements TraceSink {
  private queue: Promise<void> = Promise.resolve();
  constructor(
    readonly path: string,
    private readonly clock: () => Date = () => new Date(),
  ) {
    mkdirSync(nodePath.dirname(path), { recursive: true });
  }

  record(entry: TraceEntry): void {
    const redacted = redactDeep(entry) as Record<string, unknown>;
    const line = JSON.stringify({
      ts: entry.ts ?? this.clock().toISOString(),
      ...redacted,
    });
    this.queue = this.queue.then(
      () =>
        new Promise<void>((resolve, reject) => {
          appendFile(this.path, `${line}\n`, "utf8", (error) =>
            error ? reject(error) : resolve(),
          );
        }),
    );
  }

  flush(): Promise<void> {
    return this.queue;
  }
}

/** 默认空实现:不传 --debug 时零开销、零副作用 */
export const nullTrace: TraceSink = {
  path: "",
  record(): void {},
  async flush(): Promise<void> {},
};

/** 生成带时间戳的 trace 文件路径,位于 cwd 的 .harness-ts/traces/ 下 */
export function tracePathFor(cwd: string, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  return nodePath.join(cwd, ".harness-ts", "traces", `trace-${stamp}.jsonl`);
}
