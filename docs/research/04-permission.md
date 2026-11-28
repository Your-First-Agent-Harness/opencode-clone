# 研究笔记 04 - 权限与审批

> 状态:占位骨架(D0 建立),内容在路线图对应工作日填写。
> 填写规则见 shared/templates/research-note-template.md 与 shared/conventions.md(净室规则)。

## 元信息
- 上游仓库 / 许可 / pin:见本项目 THIRD_PARTY_NOTICES.md
- 对应上游路径(待逐条核验):

- 阅读人 / 日期 / 净室批次号:

## 1. 模块地图
| 文件/目录 | 一句话职责 | 邻居模块 |
|---|---|---|
| 上游 `permission/policy.ts`、`saved.ts`、`sql.ts` | 规则裁决、决定持久化、规则存储(D0 实测路径) | agent、tool |
| 本项目 `src/permission/glob.ts` | 双语义 glob:路径语义(单星不跨斜杠、双星跨目录)与命令语义(星号匹配任意字符) | policy |
| 本项目 `src/permission/policy.ts` | 规则顺序匹配、ask/allow/deny 裁决、无 prompter 时 fail-closed | agent loop 切面 |
| 本项目 `src/permission/prompt.ts` | readline 交互询问器、固定回答测试桩 | CLI(index.ts) |

## 2. 关键抽象

### D10 已实现(本项目)
- `PermissionRule { tool, decision, pattern? }` 来自 config;tool 支持 `*` 通配
- pattern 按工具分流:bash 对 command 做命令语义 glob;read/edit 对 cwd 解析后的绝对路径做路径语义 glob;其他工具带 pattern 不命中
- 裁决:第一条命中规则生效(具体规则须排通配规则之前);无命中走 defaultDecision,默认 ask
- ask 经 PermissionPrompter 消解为 allow/deny;**无交互通道时安全失败为 deny**(无头管道不会误放行)
- loop 切面在 `executeGuarded`:deny 不触达工具实现,直接回灌 `permission denied by policy` 工具消息,模型可换路径
- CLI:`run` 子命令接 readline prompter,`--yes` 切换固定 allow(非交互场景)
- 踩坑:块注释里出现"双星紧跟斜杠"的字符序列会提前终止注释;含模板插值字符的正则字面量在 Bun 1.1.x 解析异常,统一改 new RegExp 字符串构造

## 3. 数据流

## 4. 错误与边界

## 5. 裁剪决策(对接本项目 MVP)
| 上游能力 | 保留/砍/替代 | 理由 | 替代设计 |
|---|---|---|---|

## 6. 阅读清单
- [ ] (待填,带预估时长)

## 7. 开放问题
