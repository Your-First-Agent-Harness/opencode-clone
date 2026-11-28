/**
 * 分层配置加载(D2)。
 *
 * 合并优先级(后者覆盖前者),行为对标上游 config.ts 的多文档分层:
 *   1. 内置默认值
 *   2. 全局配置  <home>/.config/harness-ts/config.json
 *   3. 项目配置  <cwd>/harness-ts.json
 *   4. 环境变量  HARNESS_BASE_URL / HARNESS_API_KEY / HARNESS_MODEL
 *
 * 权限规则例外:全局规则排在项目规则之前(全局可压过项目),语义对标上游
 * "rules use the opposite order" 的注释。
 */

import fs from "node:fs";
import path from "node:path";
import { DEFAULT_RETRY } from "../provider/retry";
import type { ConfigFile, HarnessConfig, RedactedConfig } from "./types";

export interface LoadOptions {
  cwd?: string;
  home?: string;
  env?: Record<string, string | undefined>;
}

export const DEFAULT_CONFIG: HarnessConfig = {
  provider: {
    baseUrl: "http://localhost:11434/v1",
    apiKey: "",
    model: "local-model",
  },
  agent: { maxSteps: 25 },
  toolOutput: { maxChars: 20_000 },
  compaction: { enabled: true, maxMessages: 24, keepRecent: 8 },
  retry: { ...DEFAULT_RETRY },
  profiles: {},
  permission: { rules: [] },
};

const GLOBAL_RELATIVE = [".config", "harness-ts", "config.json"];
const PROJECT_FILE = "harness-ts.json";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 浅层递归合并:对象字段递归,数组与基本类型直接覆盖 */
export function deepMerge<T>(base: T, overlay: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(overlay)) {
    return (overlay === undefined ? base : overlay) as T;
  }
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    if (value === undefined) continue;
    result[key] = key in result ? deepMerge((base as Record<string, unknown>)[key], value) : value;
  }
  return result as T;
}

function readJsonFile(filePath: string): ConfigFile | undefined {
  if (!fs.existsSync(filePath)) return undefined;
  const raw = fs.readFileSync(filePath, "utf8");
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isPlainObject(parsed)) {
      throw new ConfigError(filePath, "配置文件顶层必须是 JSON 对象");
    }
    return parsed as ConfigFile;
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(
      filePath,
      `JSON 解析失败:${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export class ConfigError extends Error {
  constructor(
    public readonly filePath: string,
    message: string,
  ) {
    super(`${filePath}: ${message}`);
    this.name = "ConfigError";
  }
}

export function loadConfig(options: LoadOptions = {}): HarnessConfig {
  const cwd = options.cwd ?? process.cwd();
  const home = options.home ?? process.env.HOME ?? "";
  const env = options.env ?? process.env;

  // 权限规则需要特殊顺序,先把普通配置分层合并
  const globalFile = home
    ? readJsonFile(path.join(home, ...GLOBAL_RELATIVE))
    : undefined;
  const projectFile = readJsonFile(path.join(cwd, PROJECT_FILE));

  let merged = deepMerge(DEFAULT_CONFIG, globalFile ?? {});
  merged = deepMerge(merged, projectFile ?? {});

  // 环境变量作为最高优先级的 provider 覆盖
  const envOverlay: ConfigFile = {
    provider: {
      ...(env.HARNESS_BASE_URL ? { baseUrl: env.HARNESS_BASE_URL } : {}),
      ...(env.HARNESS_API_KEY ? { apiKey: env.HARNESS_API_KEY } : {}),
      ...(env.HARNESS_MODEL ? { model: env.HARNESS_MODEL } : {}),
    },
  };
  merged = deepMerge(merged, envOverlay);

  // 权限规则:全局在前、项目在后(与普通字段的覆盖方向相反)
  const globalRules = globalFile?.permission?.rules ?? [];
  const projectRules = projectFile?.permission?.rules ?? [];
  merged.permission = { rules: [...globalRules, ...projectRules] };

  return merged;
}

export function redactConfig(config: HarnessConfig): RedactedConfig {
  const profiles = Object.fromEntries(
    Object.entries(config.profiles.profiles ?? {}).map(([id, profile]) => [id, {
      name: profile.name,
      baseUrl: profile.baseUrl,
      model: profile.model,
      capabilities: profile.capabilities,
      apiKeyConfigured: profile.apiKey.length > 0,
    }]),
  );
  return {
    provider: {
      baseUrl: config.provider.baseUrl,
      model: config.provider.model,
      apiKeyConfigured: config.provider.apiKey.length > 0,
    },
    agent: config.agent,
    toolOutput: config.toolOutput,
    retry: config.retry,
    profiles,
    permission: { ruleCount: config.permission.rules.length },
  };
}
