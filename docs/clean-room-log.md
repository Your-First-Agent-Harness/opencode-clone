# 净室台账 - harness-ts

规则见 shared/conventions.md §1。每个研究/实现批次登记一行。

| 批次 | 日期 | 阅读的上游 pin 路径 | 产出模块 | 是否复制代码 | AI 提示是否含上游源码 | 备注 |
|---|---|---|---|---|---|---|
| B0 | 2026-11-28 | 仅仓库树与 README(sst/opencode@v1.19.6) | docs/research/00-overview.md | 否 | 否 | D0 结构核验 |
| B1 | 2026-11-28 | agent.ts、config.ts、config/ 目录(sst/opencode@v1.19.6,gh api 只读) | docs/research/01-agent-loop.md、src/config/ | 否 | 否 | 只记录分层顺序与行为契约,独立实现 |
| B2 | 2026-11-28 | 未读上游实现;依据 OpenAI 公开 SSE 线协议规范 | src/provider/(sse、chat)、tests/fixtures/*.sse | 否 | 否 | 裸 fetch 独立实现,报文为手写 mock 非真实密钥数据 |
| B3 | 2026-11-28 | 仅按 00 总览的行为契约(pin 版本该文件已迁移) | src/session/message.ts、docs/research/05-session.md | 否 | 否 | 判别联合与状态机自行设计 |
| B4 | 2026-11-28 | 上游 tool/plugin 组织模式(00 总览) | src/tool/、docs/research/03-tools.md | 否 | 否 | 接口与校验器自行设计 |
| B5 | 2026-11-28 | 未读上游实现;按 shell/read 行为契约 | src/tool/builtins/(read、bash)、paths.ts | 否 | 否 | Bun.spawn 封装独立实现 |
| B6 | 2026-11-28 | 未读上游实现;按 edit 行为契约 | src/tool/builtins/edit.ts | 否 | 否 | 唯一匹配+原子写自行设计 |
| B7 | 2026-11-28 | 未读上游实现;依据 OpenAI function-calling 线协议与笔记 01 契约 | src/agent/loop.ts、provider 线协议扩展 | 否 | 否 | 循环引擎独立设计 |
| B8 | 2026-11-28 | 未读上游实现;按笔记 01 契约扩展 | src/agent/loop.ts 事件与取消、src/cli/render.ts | 否 | 否 | 事件模型与取消语义自行设计 |
| B9 | 2026-11-28 | 仅上游 permission 目录名与公开行为(D0 树) | src/permission/、loop 切面 | 否 | 否 | glob 双语义与裁决引擎自行设计 |
| B10 | 2026-11-28 | 未读上游实现;按笔记 05 持久化契约 | src/session/store.ts、src/util/fs.ts | 否 | 否 | jsonl 布局与损坏隔离自行设计 |
| B11 | 2026-11-28 | 未读上游实现;按笔记 01/05 契约装配 | src/session/app.ts、src/cli/repl.ts | 否 | 否 | resume 线协议还原与 REPL 自行设计 |
| B12 | 2026-11-28 | 未读上游实现;按上下文窗口管理的公开行为契约 | src/session/compaction.ts、loop 压缩钩子 | 否 | 否 | 确定性(非 LLM)压缩,保留 system+摘要+近期窗口,自行设计 |
| B13 | 2026-11-28 | 未读上游实现;测试日无新增外部阅读 | tests/ 全链路集成测试 | 否 | 否 | mock 模型驱动真实工具/权限/存储,断言端到端行为 |
| B14 | 2026-11-28 | 仅 MCP 公开协议规范(JSON-RPC 2.0 over stdio,协议版本 2025-06-18) | src/mcp/(protocol、transport、stdio-transport、client) | 否 | 否 | NDJSON 分帧与握手时序独立实现,mock server 为自研 fixture |
| B15 | 2026-11-28 | 未读上游实现;按 B14 协议契约扩展 | src/mcp/adapter.ts、注册表接入 | 否 | 否 | passthrough schema 适配自行设计 |
| B16 | 2026-11-28 | 未读上游实现;按笔记 01 的 prompt 行为契约 | src/agent/prompt.ts | 否 | 否 | 环境事实与工具清单的确定性装配,提示词原文自撰 |
| B17 | 2026-11-28 | 未读上游实现;依据 POSIX 信号语义与 macOS pgrep 手册行为 | src/tool/builtins/bash.ts 加固、tests/bash-hardening.test.ts | 否 | 否 | 进程树递归收割独立设计;三条 shell 方案(kill 0/jobs -p/set -m)经实验否决,结论记 logs/d18.md |
| B18 | 2026-11-28 | 未读上游实现;依据 diff(1) 公开语法与终端 ANSI 通用常识 | src/cli/diff.ts、src/cli/tui.ts、tests/diff|tui.test.ts | 否 | 否 | LCS diff 与行内 spinner 渲染独立设计,无第三方框架 |
| B19 | 2026-11-28 | 未读上游实现;依据 RFC 9110 Retry-After 与指数退避公开实践 | src/provider/retry.ts、chat.ts 重试接入、tests/retry.test.ts | 否 | 否 | 分类集合、抖动公式与重试边界自行设计 |
| B20 | 2026-11-28 | 未读上游实现;依据 JSONL、CLI debug logging 与 API redaction 公开实践 | src/observability/trace.ts、provider/agent/session trace 接入、tests/trace.test.ts | 否 | 否 | JSONL 串行 sink、递归敏感字段脱敏与 --debug 生命周期自行设计 |
| B21 | 2026-11-28 | 未读上游实现;依据多后端配置、能力标签与 CLI profile 公开通用模式 | src/provider/profiles.ts、config profiles 域、CLI --profile、tests/profiles.test.ts | 否 | 否 | profile 解析快照、能力标签与密钥脱敏自行设计 |
| B22 | 2026-11-28 | 未读上游实现;依据 POSIX fsync/rename 原子性与写前日志公开常识 | src/util/fs.ts、src/session/store.ts fork/cleanup、tests/session-fork.test.ts | 否 | 否 | fsync+rename、分支复制与临时文件恢复策略自行设计 |
| B23 | 2026-11-28 | 未读上游实现;依据路径规范化、realpath 与 symlink 安全公开实践 | src/tool/paths.ts、read/edit 安全接入、permission 边界、tests/security.test.ts | 否 | 否 | 词法边界、realpath 逃逸防护与越界 fail-closed 自行设计 |
| B24 | 2026-11-28 | 未读上游实现;依据 JSON-RPC 生命周期、子进程退出与 AbortSignal 公开语义 | src/mcp/stdio-transport.ts、异常夹具与 tests/mcp-hardening.test.ts | 否 | 否 | pending 清理、噪声容错、取消关闭与 close 幂等自行设计 |
| B25 | 2026-11-28 | 未读上游实现;依据长会话窗口、预算与 soak testing 公开通用实践 | tests/soak.test.ts、compaction 固定窗口验收 | 否 | 否 | 20 轮工具 soak 与消息窗口预算断言自行设计 |
| B26 | 2026-11-28 | 本日仅整理本仓库已有实现与研究记录 | README、docs/ADR.md、研究总览、completion-checklist | 否 | 否 | 文档结构与 MVP 边界整理,无新增源码复制 |
| B27 | 2026-11-28 | 本日仅执行本仓库测试与覆盖率工具 | evidence/d028-coverage.txt、冻结日志 | 否 | 否 | 80% 门槛验收与冻结决策,无新增源码复制 |
| B28 | 2026-11-28 | 本日仅组合本仓库已有模块与测试夹具 | tests/e2e.test.ts、临时目录 e2e 验收 | 否 | 否 | 真实文件系统+真实工具,模型响应用确定性 fixture |
| B29 | 2026-11-28 | 本日仅整理本仓库已有实现、测试证据与发布元数据 | docs/retrospective.md、evidence/d030-release.txt、v0.1.0 | 否 | 否 | 复盘与发布清单,无新增源码复制 |
