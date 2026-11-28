/**
 * 权限策略引擎(D10)。
 *
 * 裁决语义:
 * - 规则按配置顺序评估,第一条命中的规则生效(具体规则应排在通配规则之前)
 * - 工具名精确匹配,"*" 为通配工具
 * - pattern 语义按工具区分:
 *   bash → 对 input.command 做 glob 匹配
 *   文件类工具(read/edit)→ 对 cwd 解析后的绝对路径做 glob 匹配
 *   其他工具 → 带 pattern 的规则不命中
 * - 无规则命中:用 defaultDecision;默认 ask 且没有交互器时安全失败为 deny
 */

import path from "node:path";
import { globMatch } from "./glob";
import { resolveWithin } from "../tool/paths";
import type { PermissionRule } from "../config";

export type PermissionVerdict = "allow" | "deny";

export interface PermissionRequest {
  tool: string;
  input: Record<string, unknown>;
}

export interface PermissionContext {
  cwd: string;
}

/** ask 规则的交互消解:CLI 接 readline,测试接 stub;返回最终允许/拒绝 */
export type PermissionPrompter = (
  request: PermissionRequest,
) => Promise<PermissionVerdict>;

export interface PolicyOptions {
  rules: PermissionRule[];
  /** 无规则命中时的策略;默认 ask(经 prompter 消解) */
  defaultDecision?: "ask" | "allow" | "deny";
  prompter?: PermissionPrompter;
}

export class PermissionPolicy {
  private readonly rules: PermissionRule[];
  private readonly defaultDecision: "ask" | "allow" | "deny";
  private readonly prompter?: PermissionPrompter;

  constructor(options: PolicyOptions) {
    this.rules = options.rules;
    this.defaultDecision = options.defaultDecision ?? "ask";
    this.prompter = options.prompter;
  }

  /** 测试友好的同步匹配判断:返回命中的规则,未命中返回 undefined */
  matchingRule(request: PermissionRequest, ctx: PermissionContext): PermissionRule | undefined {
    return this.rules.find((rule) => this.ruleMatches(rule, request, ctx));
  }

  /** 主入口:ask 规则与默认 ask 都经 prompter 消解为最终 allow/deny */
  async decide(request: PermissionRequest, ctx: PermissionContext): Promise<PermissionVerdict> {
    const rule = this.matchingRule(request, ctx);
    if (rule) {
      if (rule.decision !== "ask") return rule.decision;
      return this.ask(request);
    }
    if (this.defaultDecision === "ask") return this.ask(request);
    return this.defaultDecision;
  }

  private async ask(request: PermissionRequest): Promise<PermissionVerdict> {
    if (!this.prompter) return "deny"; // 无交互通道时安全失败
    return this.prompter(request);
  }

  private ruleMatches(
    rule: PermissionRule,
    request: PermissionRequest,
    ctx: PermissionContext,
  ): boolean {
    if (rule.tool !== "*" && rule.tool !== request.tool) return false;
    if (!rule.pattern) return true;
    return this.matchesPattern(rule.pattern, request, ctx);
  }

  private matchesPattern(
    pattern: string,
    request: PermissionRequest,
    ctx: PermissionContext,
  ): boolean {
    if (request.tool === "bash") {
      const command = request.input.command;
      // 命令字符串没有路径段概念,* 需要能匹配含 / 的整条命令
      return (
        typeof command === "string" && globMatch(pattern, command, { starCrossesSlash: true })
      );
    }

    const filePath = request.input.filePath;
    if (typeof filePath !== "string") return false;
    try {
      const absoluteTarget = resolveWithin(ctx.cwd, filePath);
      const absolutePattern = path.isAbsolute(pattern)
        ? pattern
        : resolveWithin(ctx.cwd, pattern);
      return globMatch(absolutePattern, absoluteTarget);
    } catch {
      // 越界路径不能命中 allow/deny glob;实际工具层会给出明确安全错误。
      return false;
    }
  }
}
