# harness-ts(OpenCode-clone)

学习标签目录 `OpenCode-clone`,对外代号 **harness-ts**:用 TypeScript + Bun 从零净室实现的终端 Agent Harness,对标 [`sst/opencode`](https://github.com/sst/opencode)(MIT,研究 pin `v1.19.6`)。

## MVP 范围

单 OpenAI 兼容 provider(chat completions + SSE)、bash/read/edit 三工具、JSON 文件会话、ask/allow/deny 权限、CLI 交互、MCP stdio 客户端。

## 快速开始

```bash
bun install
bun test
bunx tsc --noEmit
bun run src/index.ts hello
bun run src/index.ts config
```

需要真实模型时复制根目录 `.env.example` 为 `.env` 填入 `HARNESS_BASE_URL`、`HARNESS_API_KEY`、`HARNESS_MODEL`;默认测试全部离线 mock。

## CLI

```bash
bun run src/index.ts chat "say pong"
bun run src/index.ts run --yes "inspect the repository"
bun run src/index.ts run --debug --profile cloud "run a task"
bun run src/index.ts new --debug
bun run src/index.ts resume <session-id>
bun run src/index.ts sessions
```

`--debug` 将脱敏后的 provider 事件写入 `.harness-ts/traces/`;`--profile <id>` 从配置的 `profiles` 目录选择 provider。工具默认需要权限确认，CI 可用 `run --yes`。

项目配置示例(`harness-ts.json`):

```json
{
  "provider": { "baseUrl": "http://localhost:11434/v1", "model": "local-model" },
  "profiles": {
    "active": "cloud",
    "profiles": {
      "cloud": {
        "baseUrl": "https://api.example/v1",
        "apiKey": "sk-...",
        "model": "fast",
        "capabilities": ["tools"]
      }
    }
  }
}
```

## 开发验收

```bash
bun test
bunx tsc --noEmit
```

架构决策见 [ADR](docs/ADR.md),每日交付见 [30 天路线图](roadmap/roadmap-30d.md)。

## 导航

- [30 天路线图](roadmap/roadmap-30d.md)
- [研究笔记 00 总览](docs/research/00-overview.md)
- [第三方署名](THIRD_PARTY_NOTICES.md) · [净室台账](docs/clean-room-log.md)
- 共用约定见仓库根 `shared/conventions.md`
