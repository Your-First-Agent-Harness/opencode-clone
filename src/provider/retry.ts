/**
 * 可重试错误分类与指数退避(D20)。
 *
 * 只在"请求尚未产出流"的阶段重试:一旦 SSE 开始 yield,对端可能已经
 * 执行了副作用,透明重试不再安全,因此重试包裹的是 fetch + 响应头校验,
 * 不包裹流消费。
 *
 * 可重试条件:
 * - HTTP 429(限流)与 5xx 瞬时故障(500/502/503/504)
 * - fetch 抛出的网络层 TypeError(DNS、连接重置等)
 * 4xx 其他状态(400/401/403/404…)立即失败,不浪费配额。
 */

import type { ProviderError } from "./chat";

export interface RetryConfig {
  /** 失败后最多重试次数(总尝试 = maxRetries + 1) */
  maxRetries: number;
  /** 首次退避基数,实际延迟按 2^attempt 增长并抖动 */
  baseDelayMs: number;
  /** 退避上限,避免指数增长失控 */
  maxDelayMs: number;
}

export const DEFAULT_RETRY: RetryConfig = {
  maxRetries: 3,
  baseDelayMs: 500,
  maxDelayMs: 8_000,
};

export interface RetryOptions extends RetryConfig {
  signal?: AbortSignal;
  /** 测试注入:跳过真实计时 */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** 每次重试的可观测回调(D21 trace 也会挂这里) */
  onRetry?: (event: RetryEvent) => void;
}

export interface RetryEvent {
  /** 第几次重试,从 1 开始 */
  attempt: number;
  delayMs: number;
  reason: string;
}

const RETRIABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

export function isRetriableStatus(status: number): boolean {
  return RETRIABLE_STATUSES.has(status);
}

/**
 * 解析 Retry-After 头:优先整数秒,其次 HTTP-date;无法解析返回 undefined。
 * 结果与退避上限的裁剪交给 computeBackoff 统一处理。
 */
export function parseRetryAfter(header: string | null | undefined, now: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return undefined;
}

/**
 * 指数退避 + 全抖动:delay = random(0, min(maxDelay, base * 2^attempt))。
 * Retry-After 给定时以它为下限建议,但同样受 maxDelay 裁剪。
 */
export function computeBackoff(
  attempt: number,
  config: RetryConfig,
  options: { retryAfterMs?: number; random?: () => number } = {},
): number {
  const exponential = config.baseDelayMs * 2 ** attempt;
  const ceiling = Math.min(config.maxDelayMs, exponential);
  const jitter = (options.random ?? Math.random)() * ceiling;
  if (options.retryAfterMs === undefined) return Math.round(jitter);
  return Math.min(config.maxDelayMs, Math.max(Math.round(jitter), options.retryAfterMs));
}

function isRetriableError(error: unknown): boolean {
  if (error instanceof Error && error.name === "TypeError") return true; // fetch 网络故障
  const status = (error as ProviderError | null)?.status;
  return typeof status === "number" && isRetriableStatus(status);
}

function errorReason(error: unknown): string {
  const status = (error as ProviderError | null)?.status;
  if (typeof status === "number") return `HTTP ${status}`;
  return error instanceof Error ? error.name : "network error";
}

export interface RetriableCall<T> {
  (): Promise<T>;
}

/**
 * 执行带退避重试的调用。fn 内部抛出的 ProviderError/TypeError 按规则分类,
 * 其余错误立即上抛。重试间隔响应 AbortSignal,取消时抛 AbortError。
 */
export async function withRetry<T>(fn: RetriableCall<T>, options: RetryOptions): Promise<T> {
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  let lastError: unknown;

  for (let attempt = 0; attempt <= options.maxRetries; attempt++) {
    if (options.signal?.aborted) {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    }

    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const isLast = attempt === options.maxRetries;
      if (isLast || !isRetriableError(error)) throw error;

      const header = (error as ProviderError | null)?.retryAfterHeader;
      const retryAfterMs = parseRetryAfter(header, now());
      const delayMs = computeBackoff(attempt, options, { retryAfterMs });
      options.onRetry?.({ attempt: attempt + 1, delayMs, reason: errorReason(error) });
      await sleep(delayMs);
    }
  }
  throw lastError;
}
