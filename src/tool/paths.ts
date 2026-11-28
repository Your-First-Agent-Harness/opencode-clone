/** 路径安全工具(D6/D24)。文件类工具只能访问 cwd 内部,并拒绝符号链接逃逸。 */

import fs from "node:fs/promises";
import path from "node:path";

export class PathSecurityError extends Error {
  constructor(public readonly cwd: string, public readonly target: string, reason: string) {
    super(`path rejected: ${target} (${reason})`);
    this.name = "PathSecurityError";
  }
}

function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** 纯词法解析,先挡住绝对路径与 .. 越界。 */
export function resolveWithin(cwd: string, filePath: string): string {
  const root = path.resolve(cwd);
  const target = path.resolve(root, filePath);
  if (!isWithin(root, target)) throw new PathSecurityError(root, filePath, "outside working directory");
  return target;
}

/** 真实路径解析,拒绝现有文件或父目录通过 symlink 逃逸。 */
export async function resolveSecureWithin(cwd: string, filePath: string): Promise<string> {
  const lexical = resolveWithin(cwd, filePath);
  const root = await fs.realpath(cwd);
  let actual: string;
  try {
    actual = await fs.realpath(lexical);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const parent = await fs.realpath(path.dirname(lexical));
    actual = path.join(parent, path.basename(lexical));
  }
  if (!isWithin(root, actual)) throw new PathSecurityError(root, filePath, "symbolic link escapes working directory");
  return actual;
}
