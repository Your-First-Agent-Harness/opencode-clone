/**
 * 控制台事件渲染器(D9)。
 * 纯函数式:把 AgentEvent 流写到可替换的 writer,测试用假 writer 断言,
 * 生产环境传 process.stdout。D19 的 TUI 会实现另一套渲染器实现同一回调接口。
 */

import type { AgentEvent } from "../agent";

export interface TextWriter {
  write(text: string): void;
}

function preview(json: string, max = 80): string {
  const compact = json.replace(/\s+/g, " ").trim();
  return compact.length > max ? `${compact.slice(0, max)}…` : compact;
}

export function createConsoleRenderer(writer: TextWriter): (event: AgentEvent) => void {
  return (event: AgentEvent) => {
    switch (event.type) {
      case "text-delta":
        // 文本保持流式原样输出,不额外换行
        writer.write(event.text);
        break;
      case "tool-start":
        writer.write(`\n[tool] ${event.name}(${preview(event.argumentsJson)})\n`);
        break;
      case "tool-end":
        writer.write(
          `[tool] ${event.name} → ${event.result.ok ? "ok" : `error: ${event.result.error ?? ""}`}\n`,
        );
        break;
      case "step":
        // 回合边界不产生噪音,留给 D19 TUI 展示
        break;
    }
  };
}
