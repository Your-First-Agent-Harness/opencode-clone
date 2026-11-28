# 研究笔记 00 - 总览:sst/opencode

## 元信息
- 上游:`github.com/sst/opencode`,MIT,D0(2026-11-28)核验 star 229,639,活跃(当日有 push)
- 研究 pin:`v1.19.6`
- 技术栈:TypeScript + Bun monorepo;TUI 为 Go(Bubble Tea),通过子进程 + HTTP/SSE 驱动 core
- 净室批次:B0(D0 结构核验,未读实现细节)

## 1. 仓库地图(D0 实测的 packages 布局,已膨胀为 30+ 包)

| 路径 | 职责 | 本项目关注度 |
|---|---|---|
| `packages/core` | 全部核心子系统(agent/provider/tool/session/permission/mcp…) | 高,主要研究对象 |
| `packages/cli`、`packages/cli-rs` | CLI 入口(TS 与 Rust 新版并存) | 中 |
| `packages/tui` | Go 终端 UI | 仅行为参考 |
| `packages/sdk`、`packages/client` | 类型化 RPC 客户端 | 中 |
| `packages/server`、`packages/protocol` | Hono server 与 RPC 协议 | 中(D21 trace 参考) |
| `packages/plugin`、`packages/plugins` | 插件体系 | stretch |
| 其余(desktop、gui-plugins、identity、database 等) | 平台化扩展 | 不研究 |

## 2. core/src 关键子系统(D0 实测路径)

- `agent.ts`:agent 主循环入口;配套 `session/execution/`(执行、重启、子代理汇报)、`session/generate.ts`、`session/compaction*.ts`
- `tool/plugin/`:一文件一工具(shell、read、edit、write、grep、glob、subagent、todo、webfetch、mcp-resource…),另见 `tool/mcp.ts`、`tool/patch.txt`(补丁语法说明)
- `permission/`:`policy.ts`(规则)、`saved.ts`(持久化决定)、`sql.ts`(规则存储)
- `session/`:消息与持久化(`message.ts`、`history.ts`、`blob.ts`、`cwd-store.ts`、`event.ts`、`inbox.ts`)
- `mcp/`:`stdio.ts`、`client.ts`、`connection.ts`、`pool.ts`、`oauth.ts`、`errors.ts`
- provider:`aisdk.ts` / `aisdk-native.ts`(Vercel AI SDK 适配),模型元数据消费 models.dev
- 基础设施:`config.ts` + `config/`、`git.ts`、`filesystem/`、`event-logger.ts`、`bus.ts`、`credential/`

## 3. 关键抽象(待 D2-D5 精读后补签名)

- Message = { id, info(role/provider/model/time), parts: Part[] };Part 联合:Text / Reasoning / Tool(带状态机) / File / Step
- Tool = 参数 schema(zod/TypeBox 系)+ execute(input, ctx);三条注册路径:内置、MCP 合并、plugin hook
- 权限规则:ask / allow / deny,按工具 + bash 命令模式 + edit 路径 glob 匹配
- 会话:JSON 文档落盘到 env-paths 数据目录,按 project(cwd hash)→ session → message 组织

## 4. MVP 裁剪(对接 harness-ts)

保留:单 OpenAI 兼容 provider、bash/read/edit、文件会话、权限、CLI、MCP stdio。
砍:Go TUI(用 TS 轻量渲染替代)、LSP、插件市场、账号体系、desktop、database/SQL 持久化(用 JSON 文件)。

## 5. 阅读顺序(对应路线图)

D2 agent.ts → D3 provider → D4 session/message → D5-D7 tool/plugin → D10 permission → D11 session 持久化 → D15-16 mcp → D17 prompt 装配。

## 6. 已完成能力矩阵(D27)

| 子系统 | 当前实现 | 关键验收 |
|---|---|---|
| provider | SSE、tool calls、profile、429/5xx retry、debug trace | provider/retry/trace tests |
| agent | 多步工具回灌、取消、compaction、权限切面 | agent-loop/integration/soak |
| tools | read/bash/edit、超时进程树清理、路径与 symlink 防护 | builtins/bash-hardening/security |
| session | JSONL、原子 fsync、resume、fork、REPL | session-store/session-fork/repl |
| MCP | stdio 握手、tools/list/call、退出/取消/噪声容错 | mcp/mcp-hardening |
| CLI/TUI | chat/run/new/resume/sessions、静态/TUI、--debug/--profile | smoke/tui/trace |

## 7. 运行边界

这是学习型 MVP，不宣称覆盖生产级账号系统、插件市场、LSP、数据库、多租户隔离或完整模型目录。默认 provider 是 OpenAI-compatible endpoint；真实 API 调用需用户自行提供环境变量。

## 8. 开放问题
- v1.19.6 中工具从 `tool/*.ts` 迁移到 `tool/plugin/*.ts` 的历史原因与接口差异(D5 读 git log 确认)
- 裸 fetch 实现 SSE 与 AI SDK 抽象之间的行为差异(自己实现时以 OpenAI 官方 SSE 规范为准)
