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
    const handle = await fs.open(temp, "w");
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temp, target);
    // fsync the directory when supported; rename itself is still atomic if not.
    try {
      const dirHandle = await fs.open(directory, "r");
      try { await dirHandle.sync(); } finally { await dirHandle.close(); }
    } catch { /* Windows/filesystems without directory fsync */ }
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}
