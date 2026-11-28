/**
 * 轻量 unified diff(D19):纯函数、零依赖,供 TUI 的 edit 变更预览使用。
 *
 * 按行做 LCS(最长公共子序列)得到 context/remove/add 操作序列,
 * 再收敛成单个 unified 风格 hunk。只面向"替换片段"预览,不追求
 * git diff 的多 hunk/重命名检测等完整能力。
 */

export type DiffOp =
  | { kind: "context"; text: string }
  | { kind: "remove"; text: string }
  | { kind: "add"; text: string };

/** 去掉行尾换行 split 产生的尾空串,使行号语义与肉眼一致 */
function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** 行级 LCS 差异,保留原始顺序 */
export function lineDiff(oldText: string, newText: string): DiffOp[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const n = a.length;
  const m = b.length;

  // 自底向上的 LCS 长度表
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: "context", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: "remove", text: a[i] });
      i++;
    } else {
      ops.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < n) ops.push({ kind: "remove", text: a[i++] });
  while (j < m) ops.push({ kind: "add", text: b[j++] });
  return ops;
}

export interface UnifiedHunk {
  /** 形如 `@@ -1,3 +1,4 @@` 的 hunk 头 */
  header: string;
  /** 带 unified 前缀(空格/`-`/`+`)的行 */
  lines: string[];
}

/**
 * 把操作序列收敛为单 hunk:裁掉两端超出 contextLines 的上下文,
 * 并按裁剪后的行号生成 hunk 头。
 */
export function buildHunk(ops: DiffOp[], contextLines = 2): UnifiedHunk {
  const firstChange = ops.findIndex((op) => op.kind !== "context");
  if (firstChange === -1) {
    return { header: "@@ -0,0 +0,0 @@", lines: [] };
  }
  const lastChange = ops.findLastIndex((op) => op.kind !== "context");

  const start = Math.max(0, firstChange - contextLines);
  const end = Math.min(ops.length - 1, lastChange + contextLines);
  const slice = ops.slice(start, end + 1);

  let oldCount = 0;
  let newCount = 0;
  const lines: string[] = [];
  for (const op of slice) {
    const prefix = op.kind === "context" ? " " : op.kind === "remove" ? "-" : "+";
    lines.push(`${prefix}${op.text}`);
    if (op.kind !== "add") oldCount++;
    if (op.kind !== "remove") newCount++;
  }

  // hunk 行号从 1 开始;纯插入时旧侧起点为插入位置(至少显示为 1)
  const oldStart = oldCount === 0 ? Math.max(1, start + 1) : start + 1;
  const newStart = newCount === 0 ? Math.max(1, start + 1) : start + 1;
  const header = `@@ -${oldStart}${oldCount === 1 ? "" : `,${oldCount}`} +${newStart}${
    newCount === 1 ? "" : `,${newCount}`
  } @@`;

  return { header, lines };
}

/** 完整 unified 风格文本:文件头 + hunk 头 + 差异行 */
export function renderUnifiedDiff(filePath: string, oldText: string, newText: string): string {
  const hunk = buildHunk(lineDiff(oldText, newText));
  return [`--- a/${filePath}`, `+++ b/${filePath}`, hunk.header, ...hunk.lines].join("\n");
}
