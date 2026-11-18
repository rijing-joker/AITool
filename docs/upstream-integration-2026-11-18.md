# 2026-11-18 五上游融合实施记录

按 [实施计划](upstream-implementation-plan-2026-11-18.md) 执行，来源与固定上游 SHA 见 [评估](upstream-review-2026-11-18.md)。本记录持续更新；工作包分别验收和提交到 `dev`。

## 进度

| 工作包 | 状态 | 证据或剩余工作 |
| --- | --- | --- |
| K1 | 完成，`cdda7ea` | 共用写前校验、59 项相关测试、Linux Kimi 2.6.2 原生有效配置请求 |
| M1 | 完成，`1ba6da6` | MCP command/args 百分号 home 解析与合成路径/凭据边界回归 |
| Q1 | 完成，`c880cb9` | 模型时间线、读取一致性、历史更正与两个来源的两轮真实 sync |
| G1 | 完成 | Gemini 原生协议分页、取消、凭据恢复与独立界面复核 |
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

## Q1：Qoder runtime 模型与历史贡献

国际版和 CN 共用 `qoder-runtime-models.js`。只替换 usage 的 Auto 占位，显式 assistant 模型优先；按 native session ID 和时间选择已生效的配置，切回 Auto 会撤销具体模型归属，缺时间戳不推断。只剥离已知 UUID 格式的 BYOK 前缀。等时事件按主日志优先、文件路径、原生行顺序稳定选择，同一文件中尚未发生的配置不能倒改此前同时间 usage；文件枚举顺序不影响结果。

模型事件和 usage 使用两次异步、有界的物理 JSONL 扫描，核对同一文件身份和字节前缀 SHA-256。新追加的字节留到下次；改写/截断/读失败在队列提交前拒绝，cursor 仍由现有事务保护。读取上限为每文件 256 MiB、每记录 16 MiB、每轮 100,000 配置事件，超限保留旧统计并返回可重试错误。没有将上游的批量同步 readFileSync 移入热路径。

保留旧 Qoder 完整 JSON EOF 记录的接纳合同；真正缺少 JSON 结束部分的尾行不提交。不完整发现、损坏行或未终止尾行不作为旧贡献消失的证据。发现 API 增加完整性结果，两个 sync 来源均传入该标记。历史修正继续撤回旧 model 桶并追加新桶快照，token/cache/会话/项目总量不变，不重写共享队列。

定向回归与旧正确性测试 39 项通过，覆盖国际/CN、模型切换/Auto、未知日期、同时间顺序、历史更正、项目/其他来源、旧 EOF、半条记录、读取失败、两遍间改写及队列提交失败；日志 `/tmp/aitool-20261118-qoder-tests.log`。

`scripts/acceptance/qoder-model-sync.cjs` 从两份旧 Auto 账本出发，分别执行国际/CN 两轮真实 CLI sync。两来源各保持 12 tokens，连同原有其他来源总量 33；第二轮追加字节为 0，其他来源前缀和 cursor 哨兵保留，自动上传关闭。日志 `/tmp/aitool-20261118-qoder-sync.log`。

```sh
node scripts/acceptance/qoder-model-sync.cjs
```

Q1 收尾：Node 24.22.0 全量测试 4,972 通过、12 条件跳过、0 失败/取消；日志 `/tmp/aitool-20261118-qoder-full-node.log`。旧完整 JSON EOF 回归保留原断言并通过。架构与 diff 校验通过。

## G1：Gemini 原生模型发现

Gemini 默认协议、Claude gemini_native 与 Pi google-generative-ai 通过 `/v1beta/models` 和 `x-goog-api-key` 发现；版本后缀归一化，显式完整模型地址保留。原生响应仅跟随同 origin 的 pageToken，最多 10 页、500 模型和 8 MiB；超时与取消贯穿全部页，redirect 不转发 key。Pi 环境凭据仍受模型地址 origin 限制。

编辑器身份、协议变更与关闭会中止浏览器和上游请求，并丢弃迟到结果。错误使用本地化凭据恢复说明，保留草稿与输入。修正 Claude key 输入读取旧 preset 的问题，使显示、编辑和请求使用相同当前 key。模型菜单显示完整长 ID，支持有界滚动、40px 控件与 Escape 返回焦点。

验收：54 项后端相关测试与 47 项前端相关测试通过；最终 nullable pageToken 回归在 10 项定向测试中再次通过。Typecheck、生产构建、copy/locale/UI-hardcode/guardrails 与 diff 校验通过。真实本地 API 和合成 native 上游完成 24 个截图：简/繁、明/暗、1440/390 的凭据错误、loading 与 500 模型列表。浏览器确认 native header、draft key、无页面横向溢出和 Escape，16 次上游请求；脚本 `scripts/acceptance/gemini-models-ui.mjs`。

Impeccable 独立复核要求长 ID 可辨与 placeholder 对比达标；修复后同一 reviewer 将两项均判 resolved / ship，测得明暗对比 7.81:1 / 7.85:1。此 verdict 只覆盖两项修复；初次完整审查和截图、文档比对保留在本地 `.impeccable/review/20261118/gemini/`，机械 detector 无发现且只运行一次。未执行真实 Google key、原生 Gemini CLI、物理手机或屏幕阅读器验收。
