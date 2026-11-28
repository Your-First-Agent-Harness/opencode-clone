/**
 * 文件系统工具(D11 提取;D7 的 edit 工具首次用到原子写)。
 */

import fs from "node:fs/promises";
import path from "node:path";

/** 同目录临时文件 + rename:读者要么看到旧文件要么看到新文件,不会读到半写状态 */
export async function atomicWrite(target: string, content: string): Promise<void> {
  const directory = path.dirname(target);
  const temp = path.join(directory, `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  try {
    await fs.writeFile(temp, content, "utf8");
    await fs.rename(temp, target);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}
