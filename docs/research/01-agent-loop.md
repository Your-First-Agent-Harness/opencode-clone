# 研究笔记 01 - Agent 主循环与配置加载

## 元信息
- 上游:`sst/opencode@v1.19.6`(MIT,pin)
- 对应上游路径:`packages/core/src/agent.ts`、`config.ts`、`config/`、`session/generate.ts`、`session/execution/`
- 阅读人:工作区维护者 / 2026-11-28 / 净室批次 B1(只读 pin 源码,按行为重写,无代码复制)

## 1. 模块地图

| 文件/目录 | 职责 | 邻居模块 |
|---|---|---|
| `agent.ts` | Agent 服务包装层(Info 定义、Context.Service 注册),v1.19 已 effect-ts 服务化 | session、config |
| `session/generate.ts` | 一次模型请求的组装与流式发起 | provider、message |
| `session/execution/` | 驱动多回合循环、工具回灌、重启与子代理汇报 | tool、permission、compaction |
| `config.ts` | 配置 schema(`Info`)与多文档加载入口 | config/* 子 schema、Global、Location |
| `config/*.ts` | 各子域 schema:agent、mcp、compaction、provider、permission… | config.ts 聚合 |

## 2. 关键抽象(用自己的话)

- **配置即分层文档**:`Entry = Document | Directory`;加载顺序为全局配置目录 → 项目配置文件 → 本地覆盖文件(上游注释原文要点:"global config, project files, then .opencode files"),同名字段后者覆盖前者;权限规则使用**相反顺序**,使全局规则可以压过项目规则。
- 配置文件是 JSONC(允许注释),解析器产出结构化错误而非直接抛异常。
- **Agent 主循环的行为契约**(结合目录结构与导出签名推断,D8 实现时再以测试校正):
  1. 装配 system prompt(环境、工具清单、指令文件)
  2. 发起流式模型请求,逐块消费文本/工具调用
  3. 收到工具调用 → 权限裁决 → 执行 → 把结果作为新 Part 回灌
  4. 重复直到模型不再调用工具(或触发中断/压缩/轮次上限)
  5. 全过程的状态变化以事件形式推给 UI/存储层
- Agent 自身只是带 id/模型/工具集/提示词的**配置实体**,循环引擎在 session 层,同一引擎可跑主代理与 subagent。

## 3. 数据流

```mermaid
sequenceDiagram
    participant CLI
    participant Session as session/execution
    participant LLM as provider(流式)
    participant Tool as tool+permission
    CLI->>Session: 提交任务文本
    Session->>Session: 装配 prompt + 历史消息
    Session->>LLM: stream 请求
    LLM-->>Session: 文本块 / tool_call
    Session->>Tool: 权限裁决 → execute
    Tool-->>Session: 工具结果 Part
    Session->>LLM: 回灌结果后的新请求
    LLM-->>Session: 无工具调用 → 结束
```

## 4. 错误与边界

- 配置文件损坏:上游用 JSONC 解析器收集 ParseError,定位到文件;净室实现对损坏 JSON 报带文件路径的明确错误,不静默忽略。
- 分层缺失:任一层文件不存在都视为空层,不是错误。
- 密钥:配置打印/日志只输出 `apiKeyConfigured` 布尔,永不输出原值(D1 已建立此约定)。

## 5. 裁剪决策(对接 harness-ts MVP)

| 上游能力 | 保留/砍/替代 | 理由 | 替代设计 |
|---|---|---|---|
| effect-ts Service/Layer 架构 | 替代 | 学习重点是循环不是框架 | 普通模块 + 函数,后期需要再引入 DI |
| 完整 Info schema(20+ 域) | 裁剪 | MVP 只用 provider/模型/权限/截断 | 小而显式的 HarnessConfig 类型 |
| JSONC 注释解析 | 替代 | 减少依赖 | 先严格 JSON;注释需求出现后再换 jsonc 解析 |
| 全局规则反向覆盖 | 保留语义简化实现 | 安全语义重要 | 权限规则单独合并,全局优先于项目 |
| 配置热监听(watcher) | 砍 | MVP 无 daemon | 每次命令启动时加载一次 |

## 6. 阅读清单

- [x] `config.ts`(40min):Info schema、Entry 类型、分层顺序注释
- [x] `agent.ts`(20min):服务化外壳,确认循环不在此文件
- [ ] `session/generate.ts`(D8 前读,45min)
- [ ] `session/execution/`(D8 前读,60min)

## 7. 开放问题

- 主循环对"模型同时返回多个 tool_call"是并行还是顺序执行?留待 D8 读 execution 并用 fixture 实验确认,当前按顺序实现(更易做权限裁决)。
- compaction 的触发阈值如何表达为配置?D13 处理。

## 8. D8 实现回填(2026-11-28)

`src/agent/loop.ts` 已按上述契约实现 v1:
- `runAgentLoop` 以 WireChatMessage[] 为工作历史,每回合带 `registry.definitions()` 发起流式请求
- 工具调用顺序执行;坏 JSON 参数与 ok:false 结果都转成 tool 消息回灌,会话不中断
- 结束条件:无工具调用(finished)或达到 maxSteps(max-steps);chat 函数可注入,7 个多步用例全部 fixture 驱动
- 与上游差异:无 effect 服务化、无并行工具;权限切面 D10 加在 registry.execute 之外
- 开放问题 1 的答案维持顺序执行;并行化列为 stretch
