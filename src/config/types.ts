/**
 * 配置类型定义(D2)。
 * 对标上游 config.ts 的 Info schema,按 MVP 裁剪为五个域:
 * provider(模型接入)、agent(循环上限)、toolOutput(截断)、permission(D10 扩展)、
 * retry(D20 瞬时故障退避)。
 */

import type { RetryConfig } from "../provider/retry";
import type { ProfileConfig } from "../provider/profiles";

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AgentConfig {
  /** 单次任务最大工具回合数,防止失控循环 */
  maxSteps: number;
}

export interface ToolOutputConfig {
  /** 工具输出保留的最大字符数,超出截断并附提示 */
  maxChars: number;
}

export interface CompactionConfig {
  enabled: boolean;
  /** 线消息条数达到该阈值即触发压缩 */
  maxMessages: number;
  /** 压缩时保留最近的消息条数(含当前轮的 user 消息) */
  keepRecent: number;
}

/** 权限规则的最小形态:D10 实现规则引擎时扩展匹配语义 */
export type PermissionDecision = "ask" | "allow" | "deny";

export interface PermissionRule {
  tool: string;
  decision: PermissionDecision;
  /** 可选匹配模式:bash 命令前缀/glob 或 edit 路径 glob,D10 启用 */
  pattern?: string;
}

export interface HarnessConfig {
  provider: ProviderConfig;
  agent: AgentConfig;
  toolOutput: ToolOutputConfig;
  compaction: CompactionConfig;
  retry: RetryConfig;
  profiles: ProfileConfig;
  permission: {
    rules: PermissionRule[];
  };
}

/** 配置文件允许出现的字段(全部可选,逐层合并) */
export type ConfigFile = DeepPartial<Omit<HarnessConfig, "permission">> & {
  permission?: { rules?: PermissionRule[] };
};

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

/** 脱敏视图:任何出口(CLI 打印、trace、日志)只允许使用此形状 */
export interface RedactedConfig {
  provider: Omit<ProviderConfig, "apiKey"> & { apiKeyConfigured: boolean };
  agent: AgentConfig;
  toolOutput: ToolOutputConfig;
  retry: RetryConfig;
  profiles: Record<string, Omit<import("../provider/profiles").ProviderProfile, "apiKey"> & { apiKeyConfigured: boolean }>;
  permission: { ruleCount: number };
}
