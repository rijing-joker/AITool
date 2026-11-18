# 2026-11-18 五上游融合实施记录

按 [实施计划](upstream-implementation-plan-2026-11-18.md) 执行，来源与固定上游 SHA 见 [评估](upstream-review-2026-11-18.md)。本记录持续更新；工作包分别验收和提交到 `dev`。

## 进度

| 工作包 | 状态 | 证据或剩余工作 |
| --- | --- | --- |
| K1 | 完成，`cdda7ea` | 共用写前校验、59 项相关测试、Linux Kimi 2.6.2 原生有效配置请求 |
| M1 | 完成 | MCP command/args 百分号 home 解析与合成路径/凭据边界回归 |
| Q1 | 待实施 | Qoder 时间线、历史重归属、读取完整性与两轮 sync |
| G1 | 待实施 | Gemini 原生发现、分页与编辑状态失效 |
| H1 | 待实施 | Interactions SSE、预算状态与完整 UI |
| A1、P1、P2、C1、R1 | 待实施 | 模型归属、价格、Claude 热切换、核心及插件联调 |
| T1、S1、K2、A2、U1、U2、L1、O1 | 待实施 | 常规功能与界面/恢复验收 |
| Q2、B1、D1、W1、X1 | 待实施 | 控制台额度、AGY 删除/Windows/ACP 专项 |

## K1：Kimi 模型引用与思考等级

`kimi-model-references.js` 共用收集主模型、子代理默认和池成员引用，按 Kimi Code 2.6.2 的原生规则校验默认成员、别名、描述和实际思考能力。模型 overrides 覆盖原能力；`off` 拒绝 always_thinking，`on` 按各模型自身等级解析；仅有 effort 列表不能证明思考能力。未知原生字段继续保留。

普通模型编辑、provider 删除/断开、官方模型更新/删除/恢复/重新登录及原生编辑保存均在写入前检查。官方删除在记录 detached 意图前检查引用，失效池不会触及凭据。精确事务回滚可恢复原先无效的用户文档，不将其误当成新写入。

验收：

- `test/upstream-20261118-kimi-references.test.js` 覆盖仅被池引用的模型、旧 model 字段、池默认/描述/缺失 alias、effort/overrides、官方账号操作和真实 API 的双 store 不变性。
- 连同现有 Kimi 与 MCP 回归，Node 24.22.0 的 59 项相关测试通过；日志 `/tmp/aitool-20261118-kimi-mcp-tests.log`。
- 官方 Linux x64 Kimi 2.6.2 发布包 SHA-256：`4674a0f54c055336b497bab1502684c718819e7896cb895a2999f5dcc3960387`，与发布 checksum 一致；二进制 SHA-256：`c2070d77947b000016d1bc9c189f2e258c51f29d5f9eb537388cc44fa61c5856`。
- `scripts/acceptance/kimi-model-pool.cjs` 在临时 `KIMI_CODE_HOME` 与 loopback 模拟上游中运行官方 CLI。有效池和旧默认模型配置均成功，各产生一次模拟推理。未使用真实账号；日志 `/tmp/aitool-20261118-kimi-native.log`。

固定官方规则：[子代理池](https://github.com/MoonshotAI/kimi-code/blob/%40moonshot-ai%2Fkimi-code%402.6.2/packages/agent-core-v2/src/session/subagent/configSection.ts)、[思考能力](https://github.com/MoonshotAI/kimi-code/blob/%40moonshot-ai%2Fkimi-code%402.6.2/packages/agent-core-v2/src/llm-adapter/model/thinking.ts)。原生 `doctor` 的 schema 检查和 `-p` 文本模式启动没有在首轮请求前拒绝所有无效池，因此原生负例不计为通过，写入拒绝由 AiTool 的回归验证。尚未执行原生子代理调用、macOS 或 Windows CLI 验收。

复现原生有效配置验收：

```sh
node scripts/acceptance/kimi-model-pool.cjs /absolute/path/to/kimi
```

## M1：MCP 命令的百分号 home

共用 resolver 在 command/args 中将 `%USERPROFILE%`（大小写兼容）映射到已有 home 展开路径，保留原有 HOME/USERPROFILE 优先级。其他 `%NAME%` 和 env/headers 中的百分号文本保持原样，凭据 envref 仍只在显式运行时检查/调用中解析。原生投影与 Hub 继续共用 resolver。

`test/upstream-20261106-compat.test.js` 的新增回归覆盖百分号、美元/大括号和 tilde 路径、空格/字面 dollar、未知变量、源 spec 不变及原生投影。没有更改凭据语法或增加系统环境写入。

## 首批共用验证

Node 24.22.0 全量 `npm test`：4,963 通过、12 条件跳过、0 失败/取消；日志 `/tmp/aitool-20261118-stage-a1-node.log`。`validate:guardrails` 与 `git diff --check` 通过。首批未修改 Dashboard；本批没有将之前的 UI 构建或截图当成新增功能的验收。
