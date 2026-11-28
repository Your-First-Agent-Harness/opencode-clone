/**
 * 路径工具(D6)。
 * 所有文件类工具的相对路径都基于 ToolContext.cwd 解析;
 * D24 安全对抗日在此函数上补越界断言(符号链接逃逸、glob 绕过等)。
 */

import path from "node:path";

export function resolveWithin(cwd: string, filePath: string): string {
  return path.resolve(cwd, filePath);
}
