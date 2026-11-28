# harness-ts(OpenCode-clone)

学习标签目录 `OpenCode-clone`,对外代号 **harness-ts**:用 TypeScript + Bun 从零净室实现的终端 Agent Harness,对标 [`sst/opencode`](https://github.com/sst/opencode)(MIT,研究 pin `v1.19.6`)。

## MVP 范围

单 OpenAI 兼容 provider(chat completions + SSE)、bash/read/edit 三工具、JSON 文件会话、ask/allow/deny 权限、CLI 交互、MCP stdio 客户端。

## 快速开始(Day 1 骨架)

```bash
bun install
bun test
bunx tsc --noEmit
bun run src/index.ts hello
```

需要真实模型时复制根目录 `.env.example` 为 `.env` 填入 `HARNESS_*` 变量;默认测试全部离线 mock。

## 导航

- [30 天路线图](roadmap/roadmap-30d.md)
- [研究笔记 00 总览](docs/research/00-overview.md)
- [第三方署名](THIRD_PARTY_NOTICES.md) · [净室台账](docs/clean-room-log.md)
- 共用约定见仓库根 `shared/conventions.md`
