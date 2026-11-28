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
