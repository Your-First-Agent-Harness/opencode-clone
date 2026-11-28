# 研究笔记 03 - Tool 工具体系

> 状态:占位骨架(D0 建立),内容在路线图对应工作日填写。
> 填写规则见 shared/templates/research-note-template.md 与 shared/conventions.md(净室规则)。

## 元信息
- 上游仓库 / 许可 / pin:见本项目 THIRD_PARTY_NOTICES.md
- 对应上游路径(待逐条核验):

- 阅读人 / 日期 / 净室批次号:

## 1. 模块地图
| 文件/目录 | 一句话职责 | 邻居模块 |
|---|---|---|
| 上游 `tool/plugin/*.ts` | 一文件一工具(shell/read/edit/write/grep/glob/subagent…),参数 schema + execute | agent、permission、mcp |
| 上游 `tool/mcp.ts` | 把 MCP server 工具适配进同一注册体系(D15 对照) | mcp/ |
| 本项目 `src/tool/types.ts` | D5:ParamSpec 自描述、ToolDefinition、OpenAI JSON Schema 生成、截断 | registry、provider |
| 本项目 `src/tool/registry.ts` | D5:注册唯一性、入参校验、异常收敛、输出截断 | agent loop(D8) |

## 2. 关键抽象

### D5 已实现(本项目)
- `ToolDefinition { name, description, parameters, execute(input, ctx) }`;一文件一工具的组织方式与上游一致
- `ParamSpec` 轻量自描述(string/number/boolean + enum + required),`toOpenAiTool` 翻译成 function-calling JSON Schema——不引 zod,零运行时依赖
- `ToolRegistry.execute` 的关键设计:**运行期问题全部收敛为 `{ok:false,error}` 而非抛异常**(未知工具、坏参数、工具内部 throw),让 D8 主循环可以把错误回灌给模型自我修复
- 入参校验:required 缺失、类型不符、enum 越界、未知参数四类;输出按 `ctx.maxChars` 截断并明示丢失字符数
- 与上游差异:上游工具上下文含 session/权限钩子等丰富服务;MVP 的 ToolContext 只有 cwd/maxChars/signal,权限在 D10 作为循环外层切面处理

## 3. 数据流

## 4. 错误与边界

## 5. 裁剪决策(对接本项目 MVP)
| 上游能力 | 保留/砍/替代 | 理由 | 替代设计 |
|---|---|---|---|

## 6. 阅读清单
- [ ] (待填,带预估时长)

## 7. 开放问题
