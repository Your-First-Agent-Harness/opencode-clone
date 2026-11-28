# Architecture Decision Records

## ADR-001: 纯 TypeScript + Bun

**状态:** accepted  
**日期:** 2026-11-28

使用 TypeScript + Bun 实现核心 harness。原因是类型建模、原生 fetch/ReadableStream、快速离线测试与单一运行时足以覆盖 MVP；不引入 AI SDK，以便清晰学习 SSE、工具调用和重试边界。

## ADR-002: provider 只在流开始前透明重试

**状态:** accepted

429 与指定 5xx 使用指数退避；SSE 已产生内容后不自动重放。后者可能重复模型请求或工具副作用，因此失败直接交给调用层处理。

## ADR-003: 文件会话采用 JSONL + 原子 meta

**状态:** accepted

消息追加到 `messages.jsonl`，元数据通过 temp + fsync + rename 更新。这样单条损坏可定位，元数据不会暴露半写状态；D23 增加 fork 与临时文件清理。

## ADR-004: 工具权限与路径安全双层防护

**状态:** accepted

PermissionPolicy 负责规则裁决，工具自身仍拒绝 cwd 外部路径和 symlink 逃逸。安全不能只依赖模型或配置正确性。

## ADR-005: MCP stdio 独立生命周期

**状态:** accepted

Transport 负责子进程、JSON-RPC pending、超时、退出、取消和关闭；McpClient 只负责协议语义。这样 server 崩溃不会让 agent 永久等待。

## ADR-006: trace 默认空实现

**状态:** accepted

`--debug` 才创建 JSONL sink；默认 null sink 不落盘。所有 trace 写入前递归脱敏 authorization、apiKey、Bearer 和 sk-* 形态字符串。

## ADR-007: MVP 采用轻量 TUI

**状态:** accepted

仅用 ANSI 行重绘实现 spinner、工具状态与 edit diff 预览，不引入全屏终端框架；非 TTY 自动退化为确定性静态输出，便于 CI 与测试。
