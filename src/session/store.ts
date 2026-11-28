/**
 * 文件会话存储(D11)。
 *
 * 布局(默认根目录 <cwd>/.harness-ts/sessions):
 *   <session-id>/meta.json     会话元信息(原子写)
 *   <session-id>/messages.jsonl  每行一个序列化消息信封(追加写)
 *
 * 选 jsonl 而非每消息一文件:追加写对崩溃友好,单条损坏可定位行号而不毁全量;
 * D23 崩溃安全日再补 fsync 与残留临时文件清理。
 */

import fs from "node:fs/promises";
import path from "node:path";
import { atomicWrite } from "../util/fs";
import {
  deserializeMessage,
  serializeMessage,
  type Message,
} from "./message";

export interface SessionMeta {
  id: string;
  cwd: string;
  model: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

export class SessionStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionStoreError";
  }
}

export class SessionCorruptionError extends SessionStoreError {
  constructor(
    public readonly filePath: string,
    public readonly lineNumber: number,
    cause: unknown,
  ) {
    super(`${filePath}:${lineNumber}: corrupt message line: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "SessionCorruptionError";
  }
}

export class SessionStore {
  constructor(private readonly rootDir: string) {}

  sessionDir(sessionId: string): string {
    return path.join(this.rootDir, sessionId);
  }

  private metaPath(sessionId: string): string {
    return path.join(this.sessionDir(sessionId), "meta.json");
  }

  private messagesPath(sessionId: string): string {
    return path.join(this.sessionDir(sessionId), "messages.jsonl");
  }

  async createSession(input: { cwd: string; model: string; id?: string; now?: number }): Promise<SessionMeta> {
    const id = input.id ?? crypto.randomUUID();
    const now = input.now ?? Date.now();
    await fs.mkdir(this.sessionDir(id), { recursive: true });
    const meta: SessionMeta = {
      id,
      cwd: input.cwd,
      model: input.model,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    };
    await atomicWrite(this.metaPath(id), JSON.stringify(meta, null, 2));
    const messagesHandle = await fs.open(this.messagesPath(id), "w");
    try { await messagesHandle.sync(); } finally { await messagesHandle.close(); }
    return meta;
  }

  async appendMessage(sessionId: string, message: Message, now: number = Date.now()): Promise<SessionMeta> {
    const meta = await this.getMeta(sessionId);
    const handle = await fs.open(this.messagesPath(sessionId), "a");
    try {
      await handle.writeFile(`${serializeMessage(message)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    const updated: SessionMeta = {
      ...meta,
      updatedAt: now,
      messageCount: meta.messageCount + 1,
    };
    await atomicWrite(this.metaPath(sessionId), JSON.stringify(updated, null, 2));
    return updated;
  }

  /** 创建已有会话的独立分支,保留历史但使用新的元数据时间戳。 */
  async forkSession(sourceId: string, input: { id?: string; now?: number } = {}): Promise<SessionMeta> {
    const source = await this.getMeta(sourceId);
    const sourceMessages = await fs.readFile(this.messagesPath(sourceId), "utf8");
    const id = input.id ?? crypto.randomUUID();
    const now = input.now ?? Date.now();
    await fs.mkdir(this.sessionDir(id), { recursive: true });
    const meta: SessionMeta = { ...source, id, createdAt: now, updatedAt: now };
    await atomicWrite(this.metaPath(id), JSON.stringify(meta, null, 2));
    const handle = await fs.open(this.messagesPath(id), "w");
    try { await handle.writeFile(sourceMessages, "utf8"); await handle.sync(); } finally { await handle.close(); }
    return meta;
  }

  /** 清理上次崩溃遗留的同目录临时文件,不触碰正式文件。 */
  async cleanupTempFiles(sessionId?: string): Promise<number> {
    const dirs = sessionId ? [this.sessionDir(sessionId)] : await this.listSessionDirs();
    let removed = 0;
    for (const dir of dirs) {
      let entries: string[];
      try { entries = await fs.readdir(dir); } catch { continue; }
      for (const entry of entries) {
        if (!entry.startsWith(".") || !entry.endsWith(".tmp")) continue;
        await fs.rm(path.join(dir, entry), { force: true });
        removed++;
      }
    }
    return removed;
  }

  private async listSessionDirs(): Promise<string[]> {
    try {
      const entries = await fs.readdir(this.rootDir, { withFileTypes: true });
      return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(this.rootDir, entry.name));
    } catch { return []; }
  }

  async getMeta(sessionId: string): Promise<SessionMeta> {
    try {
      const raw = await fs.readFile(this.metaPath(sessionId), "utf8");
      return JSON.parse(raw) as SessionMeta;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new SessionStoreError(`session not found: ${sessionId}`);
      }
      throw error;
    }
  }

  async loadMessages(sessionId: string): Promise<Message[]> {
    const file = this.messagesPath(sessionId);
    let raw: string;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new SessionStoreError(`session not found: ${sessionId}`);
      }
      throw error;
    }

    const messages: Message[] = [];
    const lines = raw.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === "") continue;
      try {
        messages.push(deserializeMessage(line));
      } catch (error) {
        throw new SessionCorruptionError(file, i + 1, error);
      }
    }
    return messages;
  }

  async listSessions(): Promise<SessionMeta[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.rootDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const metas: SessionMeta[] = [];
    for (const entry of entries) {
      try {
        metas.push(await this.getMeta(entry));
      } catch (error) {
        if (error instanceof SessionStoreError) continue; // 非会话目录跳过
        throw error;
      }
    }
    return metas.sort((a, b) => a.createdAt - b.createdAt);
  }
}
