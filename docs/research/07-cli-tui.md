# 研究笔记 07 - CLI 与 TUI

> 状态:占位骨架(D0 建立),内容在路线图对应工作日填写。
> 填写规则见 shared/templates/research-note-template.md 与 shared/conventions.md(净室规则)。

## 元信息
- 上游仓库 / 许可 / pin:见本项目 THIRD_PARTY_NOTICES.md
- 对应上游路径(待逐条核验):

- 阅读人 / 日期 / 净室批次号:

## 1. 模块地图
| 文件/目录 | 一句话职责 | 邻居模块 |
|---|---|---|
| 上游 `packages/cli`、`packages/tui`(Go) | CLI 入口与终端 UI,经 RPC 驱动 core | core、server |
| 本项目 `src/cli/parse-args.ts` | D1 最小参数解析 | index |
| 本项目 `src/cli/render.ts` | D9 控制台事件渲染器(可注入 writer) | agent 事件 |
| 本项目 `src/cli/repl.ts` | D12 行式 REPL(readline async iterator) | SessionApp |
| 本项目 `src/index.ts` | 子命令路由:hello/config/chat/run/new/resume/sessions | 全部模块 |

## 2. 关键抽象(D12 已实现)

- 一次性 `run`(不落盘)与持久化 `new`/`resume`(SessionApp + jsonl)两条入口分开,职责清晰
- REPL 只做行读取与斜杠命令,业务全在 SessionApp;流可注入,测试用 Readable.from 脚本化
- Bun 1.1.x 的 readline question() 在流结束时 reject 且丢缓冲行,必须用 `for await...of rl` 形态
- D19 的 TUI 计划:实现同一 AgentEvent 回调接口的渲染器替换 render.ts,不动 loop/app

## 3. 数据流

## 4. 错误与边界

## 5. 裁剪决策(对接本项目 MVP)
| 上游能力 | 保留/砍/替代 | 理由 | 替代设计 |
|---|---|---|---|

## 6. 阅读清单
- [ ] (待填,带预估时长)

## 7. 开放问题
