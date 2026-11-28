# 研究笔记 05 - 会话与持久化

> 状态:占位骨架(D0 建立),内容在路线图对应工作日填写。
> 填写规则见 shared/templates/research-note-template.md 与 shared/conventions.md(净室规则)。

## 元信息
- 上游仓库 / 许可 / pin:见本项目 THIRD_PARTY_NOTICES.md
- 对应上游路径(待逐条核验):

- 阅读人 / 日期 / 净室批次号:

## 1. 模块地图
| 文件/目录 | 一句话职责 | 邻居模块 |
|---|---|---|
| 上游 `session/message.ts` | Message/Part 领域模型(D4 行为对照,源码在 pin 版本已迁移,以 00 总览记录的形状为准) | provider、tool |
| 本项目 `src/session/message.ts` | D4 落地:判别联合 Part、工具状态机、版本化序列化 | provider(D8 衔接)、storage(D11) |

## 2. 关键抽象

### D4 已实现(本项目)
- `Message { id, info{role, providerId?, modelId?, time}, parts: Part[] }`
- Part 判别联合:`text` / `reasoning` / `tool`;ToolPart 带状态机 `pending→running→completed|error`,终态不可迁移
- 落盘信封 `Envelope { schemaVersion: 1, message }`,反序列化逐项校验,坏帧/未知类型/版本不符抛 MessageValidationError
- 与上游差异:不引 zod/effect,手写判别联合校验(零运行时依赖,错误消息自带字段上下文)

### D11 已实现:文件会话存储(`src/session/store.ts`)
- 布局:`<cwd>/.harness-ts/sessions/<id>/{meta.json, messages.jsonl}`
- meta.json:id/cwd/model/时间戳/messageCount,pretty JSON 原子写;messages.jsonl:每行一个 D4 版本化信封,追加写
- jsonl 选型理由:追加写对崩溃友好,单条损坏可按行号定位(`SessionCorruptionError` 带文件路径与行号),不毁全量
- 新进程用同一根目录新建 SessionStore 即可 resume,测试用双实例验证 round-trip
- 原子写提取到 `src/util/fs.ts`,D7 edit 工具改为复用,消除重复实现
- 待 D23 加固:fsync 语义、残留 .tmp 清理、fork 语义

## 3. 数据流

## 4. 错误与边界

## 5. 裁剪决策(对接本项目 MVP)
| 上游能力 | 保留/砍/替代 | 理由 | 替代设计 |
|---|---|---|---|

## 6. 阅读清单
- [ ] (待填,带预估时长)

## 7. 开放问题
