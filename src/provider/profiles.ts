/**
 * 多 provider profile 与模型目录(D22)。配置文件中 profiles 只保存连接信息,
 * 运行时通过 resolveProfile 选择一个不可变快照,避免 CLI 到处拼接 baseUrl/model。
 */

import type { ProviderConfig } from "../config/types";

export interface ProviderProfile extends ProviderConfig {
  /** 人类可读名称;缺省使用 profile key */
  name?: string;
  /** 可选能力标签,供 UI/策略层筛选 */
  capabilities?: string[];
}

export type ProfileMap = Record<string, ProviderProfile>;

export interface ProfileConfig {
  active?: string;
  profiles?: ProfileMap;
}

export interface ResolvedProfile {
  id: string;
  name: string;
  provider: ProviderConfig;
  capabilities: string[];
}

export class ProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileError";
  }
}

export function resolveProfile(
  profiles: ProfileMap | undefined,
  active: string | undefined,
  fallback: ProviderConfig,
): ResolvedProfile {
  if (!profiles || Object.keys(profiles).length === 0) {
    return { id: "default", name: "default", provider: { ...fallback }, capabilities: [] };
  }
  const id = active ?? Object.keys(profiles)[0];
  const profile = profiles[id];
  if (!profile) throw new ProfileError(`unknown provider profile: ${id}`);
  if (!profile.baseUrl || !profile.model) throw new ProfileError(`invalid provider profile: ${id}`);
  const { name, capabilities, ...provider } = profile;
  return {
    id,
    name: name ?? id,
    provider: { ...provider },
    capabilities: [...(capabilities ?? [])],
  };
}

export function listProfiles(profiles: ProfileMap | undefined): string[] {
  return Object.keys(profiles ?? {});
}
