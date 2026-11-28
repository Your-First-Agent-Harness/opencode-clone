import { afterEach, describe, expect, test } from "bun:test";
import type { AgentEvent } from "../src/agent";
import { createCliEventRenderer, createTuiRenderer, spinnerFrame, type TuiTimers } from "../src/cli/tui";

function collectingWriter() {
  const chunks: string[] = [];
  return { writer: { write: (text: string) => chunks.push(text) }, output: () => chunks.join("") };
}

function fakeTimers(): TuiTimers & { tick: () => void; clearCount: () => number } {
  let fn: (() => void) | undefined;
  let clears = 0;
  return {
    setInterval: (callback) => {
      fn = callback;
      return 1;
    },
    clearInterval: () => {
      clears++;
      fn = undefined;
    },
    tick: () => fn?.(),
    clearCount: () => clears,
  };
}

const start = (id: string, name: string, args: unknown): AgentEvent => ({
  type: "tool-start",
  toolCallId: id,
  name,
  argumentsJson: JSON.stringify(args),
});
const end = (id: string, name: string, ok: boolean, error?: string): AgentEvent => ({
  type: "tool-end",
  toolCallId: id,
  name,
  result: ok ? { ok: true, output: "done" } : { ok: false, output: "", error: error ?? "boom" },
});

let renderers: ReturnType<typeof createTuiRenderer>[] = [];
afterEach(() => {
  for (const renderer of renderers) renderer.dispose();
  renderers = [];
});

describe("non-TTY renderer (deterministic)", () => {
  test("tool start and success render static marker lines", () => {
    const { writer, output } = collectingWriter();
    const renderer = createTuiRenderer(writer);
    renderers.push(renderer);

    renderer.handle(start("c1", "bash", { command: "pwd" }));
    renderer.handle(end("c1", "bash", true));

    const text = output();
    expect(text).toContain("▶ bash(");
    expect(text).toContain('"command":"pwd"');
    expect(text).toContain("✓ bash");
    expect(text).not.toContain("\r");
  });

  test("failed tool ends with an error line", () => {
    const { writer, output } = collectingWriter();
    const renderer = createTuiRenderer(writer);
    renderers.push(renderer);

    renderer.handle(start("c1", "read", { filePath: "/missing" }));
    renderer.handle(end("c1", "read", false, "file not found: /missing"));

    expect(output()).toContain("✗ read: file not found: /missing");
  });

  test("edit start prints a unified diff preview before the status line", () => {
    const { writer, output } = collectingWriter();
    const renderer = createTuiRenderer(writer);
    renderers.push(renderer);

    renderer.handle(
      start("c1", "edit", {
        filePath: "src/app.ts",
        oldString: "const x = 1;",
        newString: "const x = 2;",
      }),
    );

    const text = output();
    expect(text).toContain("--- a/src/app.ts");
    expect(text).toContain("-const x = 1;");
    expect(text).toContain("+const x = 2;");
    expect(text.indexOf("--- a/")).toBeLessThan(text.indexOf("▶ edit("));
  });

  test("text deltas stream through verbatim", () => {
    const { writer, output } = collectingWriter();
    const renderer = createTuiRenderer(writer);
    renderers.push(renderer);

    renderer.handle({ type: "text-delta", text: "hello " });
    renderer.handle({ type: "text-delta", text: "world" });

    expect(output()).toBe("hello world");
  });

  test("malformed edit arguments do not break rendering", () => {
    const { writer, output } = collectingWriter();
    const renderer = createTuiRenderer(writer);
    renderers.push(renderer);

    expect(() =>
      renderer.handle({ type: "tool-start", toolCallId: "c1", name: "edit", argumentsJson: "{bad" }),
    ).not.toThrow();
    expect(output()).toContain("▶ edit(");
  });
});

describe("TTY renderer (spinner)", () => {
  test("animates a redraw line on timer ticks and clears it on tool end", () => {
    const { writer, output } = collectingWriter();
    const timers = fakeTimers();
    const renderer = createTuiRenderer(writer, { tty: true, timers, frameIntervalMs: 10 });
    renderers.push(renderer);

    renderer.handle(start("c1", "bash", { command: "sleep 1" }));
    expect(output()).not.toContain("▶"); // TTY 下不打静态行

    timers.tick();
    timers.tick();
    const animated = output();
    expect(animated).toContain("\r");
    expect(animated).toContain(spinnerFrame(1));
    expect(animated).toContain("bash");

    renderer.handle(end("c1", "bash", true));
    expect(timers.clearCount()).toBe(1);
    expect(output()).toContain("✓ bash");
  });

  test("shows concurrent in-flight count and keeps spinning until all finish", () => {
    const { writer, output } = collectingWriter();
    const timers = fakeTimers();
    const renderer = createTuiRenderer(writer, { tty: true, timers });
    renderers.push(renderer);

    renderer.handle(start("c1", "bash", { command: "a" }));
    renderer.handle(start("c2", "read", { filePath: "f" }));
    timers.tick();
    expect(output()).toContain("(+1 more)");

    renderer.handle(end("c1", "bash", true));
    expect(timers.clearCount()).toBe(0); // 还有一个在途,计时器保留
    timers.tick();
    // 累积 writer 保留历史帧,断言最新一帧不再带并发后缀
    const lastFrame = output().split("\r").at(-2) ?? "";
    expect(lastFrame).not.toContain("(+1 more)");
    expect(lastFrame).toContain("read");

    renderer.handle(end("c2", "read", true));
    expect(timers.clearCount()).toBe(1);
  });

  test("text delta erases the spinner line before streaming model text", () => {
    const { writer, output } = collectingWriter();
    const timers = fakeTimers();
    const renderer = createTuiRenderer(writer, { tty: true, timers });
    renderers.push(renderer);

    renderer.handle(start("c1", "bash", { command: "pwd" }));
    renderer.handle({ type: "text-delta", text: "answer" });

    const text = output();
    expect(text).toContain("\x1b[2K");
    expect(text.endsWith("answer")).toBe(true);
  });

  test("dispose stops the interval", () => {
    const { writer } = collectingWriter();
    const timers = fakeTimers();
    const renderer = createTuiRenderer(writer, { tty: true, timers });
    renderer.handle(start("c1", "bash", { command: "pwd" }));
    renderer.dispose();
    expect(timers.clearCount()).toBe(1);
  });
});

describe("createCliEventRenderer factory", () => {
  test("non-TTY stream falls back to the static console renderer", () => {
    const { writer, output } = collectingWriter();
    const renderer = createCliEventRenderer(writer);
    renderer.onEvent(start("c1", "bash", { command: "pwd" }));
    renderer.onEvent(end("c1", "bash", true));
    renderer.dispose(); // 无计时器也必须安全
    expect(output()).toContain("[tool] bash");
    expect(output()).not.toContain("▶");
  });

  test("TTY stream selects the animated renderer", () => {
    const { writer, output } = collectingWriter();
    const renderer = createCliEventRenderer({ write: writer.write, isTTY: true });
    // TTY 路径不打 console 渲染器的静态行
    renderer.onEvent(start("c1", "bash", { command: "pwd" }));
    expect(output()).not.toContain("[tool]");
    renderer.onEvent(end("c1", "bash", true));
    expect(output()).toContain("✓ bash");
    renderer.dispose(); // 必须停掉内部真实计时器
  });
});
