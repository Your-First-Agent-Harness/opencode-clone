# harness-ts 30 天开发路线图(对标 sst/opencode)

- 研究 pin:`sst/opencode@v1.19.6`(MIT;D0 已核验仓库与路径)
- 技术栈:TypeScript + Bun;Day 19 的 TUI 用轻量 TS 渲染,Go/Bubble Tea 版列为 stretch
- MVP 边界:单 OpenAI 兼容 provider、bash/read/edit 三工具、JSON 文件会话、ask/allow/deny 权限、CLI 交互、MCP stdio 客户端
- 周主题:W1 骨架+provider / W2 工具+agent loop / W3 会话+权限+CLI / W4 MCP+硬化 / D29-30 e2e 验收

| Day | 当日目标 | 上游阅读点(pin v1.19.6) | 交付物 | 验收命令 |
|---|---|---|---|---|
| D1 | 可运行工程骨架 | 仓库 README、`packages/` 布局 | package.json、src/index.ts、cli/parse-args.ts、provider/types.ts、冒烟测试 | `bun test && bunx tsc --noEmit` |
| D2 | 研究主循环;配置加载 | `packages/core/src/agent.ts`、`config.ts` | 笔记 01;config 模块读 .env 与分层配置 | `bun run src/index.ts config` 输出脱敏配置 |
| D3 | 裸 fetch + SSE 解析(不引 AI SDK,学习优先) | `aisdk.ts`、`aisdk-native.ts`、provider 目录 | provider/chat.ts 的 streamChat | mock 测试离线绿;`bun run src/index.ts chat "say pong"`(LIVE, gated on env) |
| D4 | Message/Part 数据模型 | `session/message.ts`、`session/model-request.ts` | Message{id,info,parts} + Text/Tool 联合类型 + zod 校验 | 序列化 round-trip 单测绿 |
| D5 | Tool 接口与注册表 | `tool/plugin/` 一文件一工具模式 | Tool{name,description,params,execute} + registry | registry 单测绿 |
| D6 | read、bash 工具 | `tool/plugin/read.ts`、`tool/plugin/shell.ts` | 两工具,含超时/输出截断参数 | 临时目录集成测试绿 |
| D7 | edit 工具(old/new 字符串替换) | `tool/plugin/edit.ts`、`tool/patch.txt` | edit + 冲突报错 | 周 checkpoint:测试全绿 |
| D8 | agent stream loop v1:tool_call 回灌到无调用 | `agent.ts` 的回灌与终止条件 | loop + 录制 fixture 驱动测试 | mock LLM 多步测试绿 |
| D9 | 流式渲染与 AbortController 取消 | session/execution 的取消路径 | CLI 流式输出,Ctrl-C 退出码 0 | 取消传播测试绿 |
| D10 | 权限模块 ask/allow/deny | `permission/policy.ts`、`permission/saved.ts` | 规则引擎(工具+命令模式+路径 glob)+ CLI 询问 | deny 阻断 bash 的测试绿 |
| D11 | 文件会话存储 | `session/history.ts`、`session/blob.ts`、`session/cwd-store.ts` | `.harness-ts/sessions/<id>/` 原子写 | 两次调用 resume 同会话测试绿 |
| D12 | CLI 子命令 new/resume/list + REPL | `packages/cli/` | readline/promises 交互层 | 脚本化 stdin 端到端测试 |
| D13 | compaction 上下文压缩 | `session/compaction.ts`、`compaction-background.ts` | 阈值触发摘要(mock 验证) | 长历史触发单测绿 |
| D14 | 集成联调(loop+工具+会话+权限) | 重读笔记 01/03/04/05 | 一条命令跑通全链路 | 场景测试 + 日志归档 |
| D15 | MCP stdio 客户端 | `mcp/stdio.ts`、`mcp/connection.ts`(JSON-RPC 帧) | 子进程帧协议 + initialize 握手 | 对自研 echo server 握手测试绿 |
| D16 | MCP tools/list、call 接入 registry | `mcp/client.ts`、`mcp/pool.ts`、`tool/mcp.ts` | MCP 工具可被 agent 调用 | mock LLM 调 MCP 工具测试绿 |
| D17 | system prompt 与上下文装配 | `session/cwd-instructions.ts`、`session/environment.ts` | prompt builder(cwd、git、工具清单) | 快照测试 |
| D18 | bash 加固:cwd、超时、截断、注入面 | shell 工具的边界处理 | 加固版 + 故障测试组 | 超时/截断/非零退出测试绿 |
| D19 | 轻量 TUI:spinner、工具态、edit diff 预览 | `packages/tui/`(Go 版仅作行为参考) | TS 渲染层(不引重型框架) | 手动检查清单入日志 |
| D20 | 错误分类:429 退避、工具错误回灌 | provider 错误处理路径 | 重试策略 + 错误进消息流 | 故障注入测试绿 |
| D21 | debug trace(脱敏请求/响应落文件) | `event-logger.ts`、`event/` | `--debug` trace | trace 存在且断言无 key 泄漏 |
| D22 | 多 base_url profile + 模型目录 | provider 配置与模型元数据消费方式 | profiles 配置切换 | 切 profile 单测绿 |
| D23 | 会话 fork/恢复 + 写崩溃安全 | session 持久化的原子性保证 | 原子写 + 崩溃模拟 | kill 中途后存储仍可读测试绿 |
| D24 | 安全评审:路径越界、注入、权限绕过 | permission 设计原意 | 对抗测试组 | 对抗套件全绿 |
| D25 | MCP 异常:server 崩溃/握手超时/取消 | `mcp/errors.ts`、`mcp/event-stream.ts` | 容错与子进程清理 | 异常测试绿 |
| D26 | 20 轮 soak 与 token 预算 | compaction 触发条件 | 长会话稳定性 | mock soak 测试绿 |
| D27 | 文档:README、ADR、研究笔记定稿 | 全部笔记 | 文档包 | 文档完整性清单全过 |
| D28 | 冻结,覆盖率 ≥80% | — | 测试补齐 | `bun test --coverage` 达标 |
| D29 | 临时 git 仓库 e2e 真实任务 | shared/e2e/README.md | e2e 脚本 + 日志 | 通用夹具验收全过(mock CI + 一次 LIVE) |
| D30 | 复盘、tag v0.1.0、交接 P2 | — | retrospective、tag | `git tag v0.1.0` + 清单签字 |

## 预定义裁剪清单(落后时按序砍)
1. D19 轻量 TUI(退回纯 REPL)
2. D22 多 profile(保留单 provider)
3. D13 compaction(固定窗口截断替代)
4. MCP 整体(D15-16、D25)降为 stretch
