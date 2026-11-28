export {
  ConfigError,
  DEFAULT_CONFIG,
  deepMerge,
  loadConfig,
  redactConfig,
  type LoadOptions,
} from "./load";
export type {
  AgentConfig,
  CompactionConfig,
  ConfigFile,
  HarnessConfig,
  PermissionDecision,
  PermissionRule,
  ProviderConfig,
  RedactedConfig,
  ToolOutputConfig,
} from "./types";
export type { ProfileConfig } from "../provider/profiles";
