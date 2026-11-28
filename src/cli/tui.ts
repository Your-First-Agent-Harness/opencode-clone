/**
 * 轻量 TUI 渲染器(D19):与 D9 的纯文本渲染器实现同一 AgentEvent 回调,
 * 不引重型框架、不进全屏 alternate screen,只在当前行做 spinner 重绘。
 *
 * 三块能力:
 * - spinner:模型/工具在途时的帧动画,仅 TTY 模式开启,计时器可注入(测试零等待)
 * - 工具态:tool-start 记 in-flight,tool-end 落 ✓/✗ 终态行
 * - edit diff 预览:edit 工具启动时把 oldString→newString 的 unified 片段先打出来
 *
 * 非 TTY(管道、CI、测试)输出确定性的静态行,不含 \r 重绘与 ANSI 转义。
 */

import type { AgentEvent } from "../agent";
import { createConsoleRenderer } from "./render";
import { renderUnifiedDiff } from "./diff";

export interface TuiWriter {
  write(text: string): void;
}

export interface TuiTimers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface TuiOptions {
  /** true 时启用 spinner 帧动画与行重绘;默认 false 走确定性静态输出 */
  tty?: boolean;
  frameIntervalMs?: number;
  /** 测试注入的假计时器;生产默认用全局定时器 */
  timers?: TuiTimers;
  argPreviewMax?: number;
}

export interface TuiRenderer {
  handle(event: AgentEvent): void;
  /** 清掉 spinner 计时器;会话/进程结束前必须调用,避免事件循环悬挂 */
  dispose(): void;
}

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const CLEAR_LINE = "\r\x1b[2K";
const DEFAULT_ARG_PREVIEW = 80;

/** 纯函数:按 tick 次数取 spinner 帧,便于确定性测试 */
export function spinnerFrame(tick: number): string {
  return SPINNER_FRAMES[tick % SPINNER_FRAMES.length];
}

function compactArgs(argumentsJson: string, max: number): string {
  const compact = argumentsJson.replace(/\s+/g, " ").trim();
  return compact.length > max ? `${compact.slice(0, max)}…` : compact;
}

interface InFlight {
  name: string;
  argumentsJson: string;
}

export function createTuiRenderer(writer: TuiWriter, options: TuiOptions = {}): TuiRenderer {
  const tty = options.tty === true;
  const intervalMs = options.frameIntervalMs ?? 80;
  const argMax = options.argPreviewMax ?? DEFAULT_ARG_PREVIEW;
  const timers: TuiTimers =
    options.timers ?? {
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    };

  const inFlight = new Map<string, InFlight>();
  let timer: unknown = undefined;
  let ticks = 0;

  function redrawSpinner(): void {
    if (!tty || inFlight.size === 0) return;
    const latest = [...inFlight.values()].at(-1);
    const suffix = inFlight.size > 1 ? ` (+${inFlight.size - 1} more)` : "";
    writer.write(
      `${CLEAR_LINE}${spinnerFrame(ticks)} ${latest?.name ?? "working"}${suffix}\r`,
    );
  }

  function ensureTimer(): void {
    if (!tty || timer !== undefined) return;
    timer = timers.setInterval(() => {
      ticks++;
      redrawSpinner();
    }, intervalMs);
  }

  function clearTimer(): void {
    if (timer === undefined) return;
    timers.clearInterval(timer);
    timer = undefined;
    if (tty) writer.write(CLEAR_LINE);
  }

  /** edit 工具的变更预览;参数坏 JSON 时静默跳过(通用工具态仍照常渲染) */
  function maybeRenderEditPreview(argumentsJson: string): void {
    try {
      const args = JSON.parse(argumentsJson) as Record<string, unknown>;
      if (
        typeof args.filePath === "string" &&
        typeof args.oldString === "string" &&
        typeof args.newString === "string"
      ) {
        writer.write(`${renderUnifiedDiff(args.filePath, args.oldString, args.newString)}\n`);
      }
    } catch {
      // 非合法 JSON:预览不是关键路径,忽略
    }
  }

  function onToolStart(event: Extract<AgentEvent, { type: "tool-start" }>): void {
    inFlight.set(event.toolCallId, {
      name: event.name,
      argumentsJson: event.argumentsJson,
    });
    if (event.name === "edit") maybeRenderEditPreview(event.argumentsJson);

    if (tty) {
      ensureTimer();
      redrawSpinner();
    } else {
      writer.write(`▶ ${event.name}(${compactArgs(event.argumentsJson, argMax)})\n`);
    }
  }

  function onToolEnd(event: Extract<AgentEvent, { type: "tool-end" }>): void {
    inFlight.delete(event.toolCallId);
    if (inFlight.size === 0) clearTimer();
    else if (tty) redrawSpinner();

    if (event.result.ok) {
      writer.write(`✓ ${event.name}\n`);
    } else {
      writer.write(`✗ ${event.name}: ${event.result.error ?? "unknown error"}\n`);
    }
  }

  return {
    handle(event: AgentEvent): void {
      switch (event.type) {
        case "tool-start":
          onToolStart(event);
          break;
        case "tool-end":
          onToolEnd(event);
          break;
        case "text-delta":
          // 流式文本开始前擦掉 spinner 行,避免与模型输出叠在同一行
          if (tty && timer !== undefined) writer.write(CLEAR_LINE);
          writer.write(event.text);
          break;
        case "step":
          // 回合边界不产生噪音
          break;
      }
    },
    dispose(): void {
      clearTimer();
    },
  };
}

export interface CliEventRenderer {
  onEvent: (event: AgentEvent) => void;
  dispose(): void;
}

/**
 * CLI 入口的统一工厂:TTY 用带动画的 TUI,管道/CI/重定向退化为
 * D9 的确定性静态渲染器。调用方必须在会话结束时 dispose。
 */
export function createCliEventRenderer(stream: {
  write(text: string): void;
  isTTY?: boolean;
}): CliEventRenderer {
  if (stream.isTTY === true) {
    const renderer = createTuiRenderer(stream, { tty: true });
    return { onEvent: renderer.handle, dispose: renderer.dispose };
  }
  return { onEvent: createConsoleRenderer(stream), dispose: () => {} };
}
