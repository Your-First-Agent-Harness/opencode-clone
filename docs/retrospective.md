# v0.1.0 复盘

## 交付摘要

harness-ts 是一个 TypeScript + Bun 的 clean-room Agent Harness MVP。30 天路线覆盖 provider、agent loop、工具、权限、会话、MCP、TUI、重试、trace、安全评审、profile、soak、文档与 e2e。

## 做得好的地方

1. **每天独立闭环。** D001-D030 每日分支保留,当天测试、证据、日志和 no-ff 合并均可追溯。
2. **边界清楚。** 工具错误回灌、provider 重试边界、MCP 生命周期、trace 脱敏和路径安全都有显式测试。
3. **净室可审计。** 研究笔记与 `docs/clean-room-log.md` 记录来源类别和独立设计决策。
4. **测试优先。** 最终 206 个测试全绿,tsc 0,覆盖率在 D028 达到 93.53% functions / 94.77% lines。

## 主要踩坑

- Bun `readline.question()` 在流结束时会 reject 并丢弃缓冲行,REPL 改用 async iterator。
- Bun spawn 的取消 signal 不足以可靠清理孙进程,最终改为 TypeScript 侧递归收割进程树。
- 无控制终端时 `set -m` 不会按交互 shell 预期建立作业组,不能作为进程树安全方案。
- provider 流已经产生内容后不能透明重试,否则可能重复副作用。
- 进程退出与 JSON-RPC pending 请求必须由 transport 统一清理。

## MVP 取舍

保留单 OpenAI-compatible provider、profile 选择、bash/read/edit、JSONL session、MCP stdio 和轻量 TUI。未实现 OAuth、插件市场、LSP、SQL 数据库、桌面端、完整模型目录与多租户隔离,这些列入 P2。

## P2 建议

- 增加真正的模型能力/价格/tokenizer 目录
- 引入可选持久化数据库与迁移
- MCP server pool、重连策略和更丰富资源/prompt 能力
- 插件 sandbox、web/grep/subagent 工具
- 真实 provider contract test 与性能基准

## 发布结论

v0.1.0 满足当前 MVP 验收边界,适合作为学习、实验和本地 OpenAI-compatible endpoint 的基础,不应直接宣称生产级安全或多租户能力。
