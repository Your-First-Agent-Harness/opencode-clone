import { describe, expect, test } from "bun:test";
import { buildHunk, lineDiff, renderUnifiedDiff } from "../src/cli/diff";

describe("lineDiff", () => {
  test("pure insertion keeps new lines as add ops", () => {
    const ops = lineDiff("a\nc", "a\nb\nc");
    expect(ops).toEqual([
      { kind: "context", text: "a" },
      { kind: "add", text: "b" },
      { kind: "context", text: "c" },
    ]);
  });

  test("pure deletion marks removed lines", () => {
    const ops = lineDiff("a\nb\nc", "a\nc");
    expect(ops).toEqual([
      { kind: "context", text: "a" },
      { kind: "remove", text: "b" },
      { kind: "context", text: "c" },
    ]);
  });

  test("replacement emits remove then add with surrounding context", () => {
    const ops = lineDiff("keep\nold\nend", "keep\nnew\nend");
    expect(ops).toEqual([
      { kind: "context", text: "keep" },
      { kind: "remove", text: "old" },
      { kind: "add", text: "new" },
      { kind: "context", text: "end" },
    ]);
  });

  test("trailing newline does not produce a phantom empty line", () => {
    const ops = lineDiff("a\n", "b\n");
    expect(ops).toEqual([
      { kind: "remove", text: "a" },
      { kind: "add", text: "b" },
    ]);
  });

  test("identical inputs contain no change ops", () => {
    const ops = lineDiff("same\nlines", "same\nlines");
    expect(ops.every((op) => op.kind === "context")).toBe(true);
  });
});

describe("buildHunk", () => {
  test("trims distant context and counts old/new sides correctly", () => {
    const ops = lineDiff("c0\nc1\nc2\nold\nc4\nc5\nc6", "c0\nc1\nc2\nnew\nc4\nc5\nc6");
    const hunk = buildHunk(ops, 1); // 只留 1 行上下文:c1 距变更两行,被裁掉
    expect(hunk.lines).toEqual([" c2", "-old", "+new", " c4"]);
    // 旧侧 3 行(c2,old,c4),新侧 3 行(c2,new,c4),起点为第 3 行
    expect(hunk.header).toBe("@@ -3,3 +3,3 @@");
  });

  test("single-line counts omit the count field (git 风格)", () => {
    const ops = lineDiff("x", "y");
    const hunk = buildHunk(ops);
    expect(hunk.header).toBe("@@ -1 +1 @@");
    expect(hunk.lines).toEqual(["-x", "+y"]);
  });

  test("no changes yields an empty hunk", () => {
    const hunk = buildHunk(lineDiff("same", "same"));
    expect(hunk.lines).toEqual([]);
  });
});

describe("renderUnifiedDiff", () => {
  test("includes file headers, hunk header and prefixed lines", () => {
    const text = renderUnifiedDiff("src/app.ts", "const x = 1;", "const x = 2;");
    expect(text).toContain("--- a/src/app.ts");
    expect(text).toContain("+++ b/src/app.ts");
    expect(text).toContain("@@");
    expect(text).toContain("-const x = 1;");
    expect(text).toContain("+const x = 2;");
  });
});
