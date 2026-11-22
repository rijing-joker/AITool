# 2026-11-18 五上游融合实施记录

按 [实施计划](upstream-implementation-plan-2026-11-18.md) 执行，来源与固定上游 SHA 见 [评估](upstream-review-2026-11-18.md)。本记录持续更新；工作包分别验收和提交到 `dev`。

## 进度

| 工作包 | 状态 | 证据或剩余工作 |
| --- | --- | --- |
| K1 | 完成，`cdda7ea` | 共用写前校验、59 项相关测试、Linux Kimi 2.6.2 原生有效配置请求 |
| M1 | 完成，`1ba6da6` | MCP command/args 百分号 home 解析与合成路径/凭据边界回归 |
| Q1 | 完成，`c880cb9` | 模型时间线、读取一致性、历史更正与两个来源的两轮真实 sync |
| G1 | 完成，`ffe6bdb` | Gemini 原生协议分页、取消、凭据恢复与独立界面复核 |
| H1 | 完成，`eeeef59` | 真实 HTTP 流、预算耗尽、取消、界面和独立复核 |
| A1 | 完成，`aee1bbb` | 逐次原生 generation/role/tier、账本与 transcript 一致、两轮实际 sync |
| P1 | 完成，`f81f621` | 官方价格证据、exact/alias 规则、五份 edge、独立 live index |
| P2 | 完成，`374e0e2` | 一个实际档位成本入口、未知金额、执行身份、48 张真实 API 截图与独立复核 |
| C1 | 完成，`d93ac85` | 两阶段撤销、102项组合回归、原生会话、48张界面证据与独立复核/文档比对 |
| R1 | 完成，`4bbd086` | 新安装 pin/插件 SDK 8.0.76，隔离四协议/WS/owner/插件重载与阶段全量 |
| T1 | 完成，`d94d8ff` | 共用 native/T3/managed 根、复制去重、旧 cursor、两轮 sync、reader/FTS/status |
| S1 | 完成，`2eaae74` | 多 forge 来源、不可变 commit、96 项合同回归与 80 张真实 API 界面证据；独立修复评分 ship |
| K2 | 完成，`1b5f0e7` | 原生运行选项、草稿/环境保护、官方CLI与真实API界面验收；平台/账号限制见下文 |
| A2 | 完成，`41cc9c0` | 原生 timing、AGY scanner/sidecar v35、日期/per-model consumer；实机/平台限制见下文 |
| U1 | 完成，`b8442f2` | 原生来源/旧记录分组、同快照详情、112 张实际 API 界面证据；来源修复评分 resolved/ship，文档比对完成 |
| U2 | 完成，`66af872` | 独立核心/后台任务、真实 8.0.76 选路/工具/未知计量/退出清理；两项预览修复 resolved/ship，文档比对完成 |
| L1 | 完成，`4a2999c` | scoped 命令库/API/界面、原生参数与事务回归；184 张最终截图，完整独立复核 ship，文档比对完成 |
| O1 | 实现与本机验收完成，`37af440` | 正式解析、scoped 账号/API、条目 Key；192 张最终图、完整独立复核 ship 与文档比对，真实云账号待验收 |
| Q2 | 实现与本机验收完成，`a9545b2` | 千问官方设备 PKCE 登录、独立私有账号/API、0–1 套餐窗口；184 图与完整独立复核 ship，真实账号待验收 |
| B1 | 实现与本机验收完成，`ce11d71` | 独立 Cookie 账号、月配额与各额度包、续期/CAS/失效恢复；224 张最终图，三项复评分 resolved/ship，文档比对完成；真实账号待验收 |
| D1 | 实现与 Linux 验收完成，`6ae2f41`、`c911e4e` | 原生锁/事务/私有恢复，官方 CLI 重开证据；104 图与完整独立复核 ship、文档比对；退出进程 ESRCH 回归通过，其他平台待验收 |
| W1 | 实现与隔离验收完成，`235804d` | 平台编码、scoped/CAS、指纹 journal、关闭/恢复/API/界面；216 图与移除身份修复评分 ship；Windows 实机门禁维持关闭 |
| X1 | 实现与 Linux 隔离验收完成，本包提交 | 四个里程碑、184 图、三项修正 resolved/ship、独立文档比对；官方 CLI 1.5.14 / 核心 8.0.76 的 12 请求/8 执行与两轮同步通过，真实 OAuth/其他平台待验收 |

用户明确说明目前没有可用于 Ollama/Qwen/千帆的真实云账号或 Windows 实机，要求完成实现并记录待验收项。O1/Q2/B1/W1 的实现及可运行验证继续推进；真实只读账号查询与 Windows 凭据/锁/重启等实机证据保持待验收，合成 fixtures 不替代这些证据。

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

## H1：流式健康与预算耗尽

`health-stream.js` 一次解析完整 SSE frames、CR/CRLF、多行 data、NDJSON 和多行 JSON-seq；UTF-8 跨字节解码，未结束的 SSE 不产生首字。兼容新旧 Interactions delta/completion 和嵌套步骤，完成状态支持 completed/succeeded/省略。Thinking、signature、image 与工具输出不能充当文本；空完成不标健康。已观测到的流错误优先于同批文本，错误正文和凭据不回传。健康首字检测仍在收到文本时停止，不能据此证明之后整个生成成功。

Gemini/OpenAI Chat/Responses 的可证明 reasoning-only token 上限结果单列 `budgetExhausted`，到流结束才接受，保留响应耗时且不补造文本 TTFT。原生 Gemini/Claude 生成预算采用 256；没有向 Codex/Chat 盲加不支持的 token 参数。所有结果消费者包括单模型、弹窗批量和供应商批量均用黄色预算状态；摘要区分健康/预算/失败，空输出和流错误有本地化恢复提示。手机模型身份/错误完整换行；健康和 empty 文本使用已验证的主题颜色。

探测保留四并发、64 KiB 请求/256 KiB 流、最多 120 秒和 HTTP proxy/direct dispatcher 清理。排队也受取消和超时控制；关闭或变更弹窗身份会取消实际浏览器、Node 和上游请求，双击同步锁防重复。健康探测不产生 AiTool usage ledger；真实上游或实际核心的自身计量仍由它们控制。

25 项后端相关测试通过，覆盖公共 API 的 chunk/Unicode/CR/多行/旧新完成、thinking-only、empty/tool-only、预算、多协议、错误优先、挂起/上限/queued cancel、四槽位恢复与 HTTP 客户端断开；25 项前端相关回归通过，含实际 fetch 的 AbortSignal、预算非绿色、无虚构 TTFT 与本地化错误码。Typecheck、copy/locale、构建通过；架构/UI-hardcode 的阶段检查通过。

真实健康 API + loopback Gemini SSE 完成 40 张最终截图：简/繁、明/暗、1440/390 × loading/results/budget-focused/retry-success/empty，40 次合成上游调用。模型目录/运行状态/关闭的可选接入使用 fixtures，未用实际模型或账号。独立完整审查提出 dark healthy 和 light empty 对比问题；两项一次修正后，新的独立 verdict 上下文评分均 resolved/ship，9.94:1 / 7.81:1。新上下文替换了因工具单次图片数量上限而失败的一次续接评分；完整审查未重做，verdict 只覆盖这两项。文档比对保留现有系统事实和既有漂移；机械 detector 无发现且未重跑。截图、复核与文档比对保留本地 `.impeccable/review/20261118/health/`。物理手机、真实模型服务、屏幕阅读器及独立供应商批量 badge 截图未验收；批量 badge 有源代码和交互回归。

复现：`node scripts/acceptance/provider-health-ui.mjs`，然后可用 `node scripts/acceptance/ui-contact-sheet.mjs .impeccable/review/20261118/health` 合成概览。

## A 阶段收尾

最终样式与错误恢复调整前的阶段全量：Node 24.22.0 后端 5,004 通过、12 条件跳过、前端 1,277 通过；类型、copy/locale/UI-hardcode/guardrails 和生产构建通过。其后的 H1 调整以 25 后端/25 前端相关测试、类型、文案和重新构建/截图验收补齐，不把旧全量数当成重新运行。日志 `/tmp/aitool-20261118-stage-a-final-*.log` 和 `/tmp/aitool-20261118-health-*.log`。

## A1：AGY 原生逐次模型归属

新增共用 `antigravity-native.js`，保留已有有界 protobuf/usage 解码，读取 field-21 具体模型/tier，并用 field-19 的三个已核实 role alias 解析 Carbon/Argon/Hydrogen。generic Orchestrator / Gemini Flash 不覆盖具体 ID；未知 ID 和单独的 g1-pro 保留原值，不猜测它对应哪个 Gemini 版本；有具体 field-21 时，g1-pro 的该次生成由此 ID 归属。原始 base/tier 字段保留供本地读者核对。

新 schema 通过 `steps.metadata` 的 field-20 / field-3 关联 generation index，包括省略的零；一次 SQLite 查询读取两表同一视图，显式关系覆盖旧 last_step_index，已关联的 generation 不再猜测另一步。旧无 steps 数据库仍可读。账本及 transcript 共用模型/usage 语义：fresh input、独立 cache、包含 reasoning 的 output 在各自既有列语义中转换，checksum 不另加。field-21 档位在模型归属中保留，价格归一化另由 lookup 处理。

会话 reader 验证 native DB/WAL/SHM/journal 路径，加入缓存 revision；SHM 自身 read marks 的 mtime 不代表内容改变，只用其身份/extent，DB/WAL 保留完整 revision。未知 schema/锁/读取错误不伪造已解析模型；原有账本重试与 contributions rollback 保留。analytics 的 extractor revision 由 1 改为 2，历史模型移动追加 corrections，不替换共享队列。

15 项新增回归和 56 项相关回归通过，涵盖具体 tier、planner/worker/generic/未知、零 generation index、legacy、cache-inclusive output/reasoning、账本/transcript 一致、WAL-only 变化、稳定 SHM revision、越界 DB 和读失败。Node 24.22.0 全量 5,019 通过、12 条件跳过、0 失败/取消；guardrails 和 diff 通过，日志 `/tmp/aitool-20261118-agy-{native,regressions,full-node,guardrails}.log`。

`scripts/acceptance/agy-model-sync.cjs` 从 legacy model/extractor cursor 出发，在临时 home 和保留打开的 WAL writer 中执行两轮真实 CLI sync（自动上传关闭）。Carbon-high / Hydrogen 分别归属，AGY tokens 保持 30，加其他来源哨兵总量 39；第二轮追加 0 字节，原前缀与 cursor 哨兵保留。记录 `/tmp/aitool-20261118-agy-sync.log`。此脚本使用现有 analytics scanner 的 transcript.jsonl；原生 transcript_full.jsonl 的统一发现与 T3 roots 属于后续 T1，不把直接解析当成发现验收。

固定模型 schema/role 来源：[cc-switch f37b4ba27513 native_models](https://github.com/farion1231/cc-switch/blob/f37b4ba27513/src-tauri/src/services/session_usage_agy/native_models.rs)；官方 [Orchestrator 模型说明](https://antigravity.google/docs/models) 于 2026-11-18 获取，证实同一任务在 Carbon/Argon planner 与 Hydrogen worker 间交接。未运行本机官方 AGY 二进制，也未验证 macOS/Windows 原生锁；这些不是本次读取合同已验证的能力。

## 全量检查发现的 Command Code 缓存修正

价格阶段全量检查暴露了快速同长度改写的时钟碰撞：只以 size/mtimeMs 判断未变会漏掉新的 exact record identity。修正使用同一文件描述符的 nanosecond ctime、inode/device，前后读也核对该标识；旧缓存缺标识会重读一次，贡献身份/丢失记录保留/两队列提交合同不变。

保留未变缓存只读取短 header 范围、绝不解析或重读 message body 的性能/隐私回归；没有为此在每轮扫描整个缓存正文。先前尝试的全正文摘要未保留。新增同 size/mtime 的确定性回归验证旧贡献保留、新 ID 只计一次、第三轮幂等。69 项 Command Code 回归通过；连同价格/五份 edge 的 212 项相关回归通过。最终全量 5,041 通过、12 条件跳过、0 失败/取消，日志 `/tmp/aitool-20261118-pricing-final-full-node.log`。

## P1：新模型与可证明的价格别名

官方 [价格证据](model-pricing-evidence-2026-11-18.md) 核实 Hydrogen/Muse Wonder/Qwen4 Max 的单位、effort/context、地域与 cache，补证 Carbon 的 11 月日期边界。curated 静态价、五份 edge 添加三种 SKU；live models.dev 独立刷新、不注入 curated。共用 lookup alias 支持已知 effort 与 Hydrogen worker Orchestrator，保留请求/history ID；exact 大小写/具体 effort/role/provider-qualified live price 先于别名，未核实 Full/preview/router 不能 fuzzy 继承基准。源-specific/free/事件日期合同保留。

Qwen4 1h cache creation 是现有 write 的 observed subset：本地、proxy 和五份 edge row helper 按已验证 $3/M 计算，不增加 total_tokens；输入/输出/cache/reasoning 语义保持原样。仅按量的模型调用估算，订阅与按时存储费不由这些 token 单价宣称覆盖。已保留的旧 v2 models.dev 缓存按正常 TTL 或显式刷新更新，未修改用户实际 store。

71 项初始价格/edge 相关回归通过；补充 maker-reference 回归后，连同 Command Code/完整 pricing 的 212 项通过。最终全量后端 5,041 通过、12 条件跳过、0 失败/取消；guardrails 和 diff 通过。实际 models.dev snapshot/isolated store 验收通过，日志 `/tmp/aitool-20261118-models-dev-snapshot.log`，未运行云端 SQL 或部署 edge。

## P2：按实际档位估算请求成本

`request-cost.js` 为请求列表、详情、CSV、汇总、heatmap、budget 和 manual balance 提供同一个读取时估价入口。优先实际 `response_model` 与 `responseServiceTier`，其次 observed upstream tier/speed；client `service_tier` 与 `effective_service_tier` 不当作收费证据。旧记录保留旧语义的估算并标记 legacy。完整独立 Fast SKU 或显式完整 tier/context rates 才能覆盖标准价格；没有猜测 Priority/Flex 倍率。未知 tier、缺 cache/context 价格返回 null 及 reason；保留 v2 token 交集、独立 Gemini reasoning 和 1h cache write 合同。

models.dev 公开 context tiers 按完整 request input 选价；price revision 是实际 models JSON 的 SHA-256，同 fetchedAt 换价格也会变化。API 提供估算时间、价格更新时间/版本和已定价小计；存在未定价成功请求时总额为 null。budget 未知窗口不显示零或正常额度，heatmap 未知金额用破折号及黄色 cost cell。manual balance 将价格不完整与历史覆盖不足分别说明；所有旧 append-only records 保留，筛选不是历史改写。

实际核心 8.0.76 的 WS 验收揭示客户端连接 `request_id` 共用：6 次上游调用保留 6 条记录和 6 个 `execution_id`，只有 4 个 request ID。手动余额优先使用 native execution，旧行使用 event timestamp/upstream scope 识别重复；请求行展开/重测状态和 CSV 同样保留执行身份，不修改 ledger ID。取消、失败及同 event 重复仍不消费余额。该实际核心脚本归 R1 提交，8.0.69 的 pin 尚未改变。

验证：43 项成本/预算/价格/余额相关回归及后续 29 项 bridge/余额/HTTP 组合回归通过；43 项 Requests/heatmap 前端相关测试通过。最终全量后端 5,049 通过、12 条件跳过、0 失败/取消；前端 1,281 通过。兼容性测试在不同读取之间独立核对估算时钟，再比较相同 aggregates。Typecheck、生产构建、copy/locale/UI-hardcode/guardrails 和 diff 通过；日志 `/tmp/aitool-20261118-request-cost-{tests,final-node-targets,ui-tests,full-node-final,full-ui,typecheck,build}.log`。

`scripts/acceptance/request-cost-ui.mjs` 以实际本地成本 API、隔离 pricing/records/settings/balance 与已构建 Dashboard 完成 48 张最终截图：简/繁、亮/暗、1440/390 × loading/partial/detail/balance/priced-filter/empty。确认 actual/requested 冲突、价格、同连接执行、CSV、价格缺失独立于完整历史，以及 503 refresh 保留旧行。页面内部滚动区置于相应状态，文档保持顶部；没有为了全额展示修改未知请求。Detector 在四个改动页面上仅运行一次、无发现；独立复核与文档比对正在进行。截图和复核材料只留在 `.impeccable/`。物理设备、真实账单和屏幕阅读器未验收。

官方 OpenAI Priority 价格页面及 Markdown/platform fallback 在本次网络中返回 403；未将获取失败当作价格证据。没有完整可靠 rates 的实际 Priority 请求保持 unpriced，直到 models.dev/经核实的价格数据具备完整条目。

P2 独立复核提出一个价格正确性修复：models.dev 缺 input/output/cache rate 的归一化曾写入零。现保留 null 缺价，显式有限零才是零价；新 store 的 `rateEvidenceVersion: 1` 标识保留来源证据。旧 v2 缓存带 `legacyCoercedRates`，有 observed tier 的正用量不能把其模糊零当收费证据；无 observed tier 的旧记录保留原先低证据路径，正常 TTL/手动刷新后使用新数据。SKU/context 选择和共享金额运算逐个检查实际计费 component，缺价格不只返回已知小计。刷新不增加 usage。

修复后 45 项相关测试通过，最终全量后端 5,051 通过、12 条件跳过、0 失败/取消；生产重新构建与 guardrails 通过。Frontend 源码没有再改动，沿用已通过的 1,281 项全量。48 张同名截图全部重捕获：两条已定价、三条未知（含实际 default 的缺 cache/output 价）和一条明确零价，CSV 与真实 records/stats/budget/heatmap/balance 共同断言缺价不冒充零。已送回同一 reviewer 对单项修复评分；没有第二次 detector。日志 `/tmp/aitool-20261118-request-cost-rate-fix-{tests,full-node,build,browser,guardrails}.log`。

同一 reviewer 最终对该单项缺价修复判 resolved / ship，并通过直接 probe 核对 fresh store、旧模糊零、API/CSV；该 verdict 没有重做全界面/原生设备/真实账单或 accessibility 审查。复核在先前 48 张图之外只打开一次更新的 contact sheet，未触发图片上限，也没有使用替代 reviewer。Fresh documenter 已完成系统比对，保留 PRODUCT.md / DESIGN.md / sidecar；中性色来源、8px/12px 控件与 Card elevation 的既有文档漂移仅报告、未修复。证据在本地 `documentation-check.md`。

## C1：Claude 运行中配置的有条件撤销

`claude-env-retraction.js` 在 provider 投影时暂时将上一条目仍拥有、目标未定义且 live 值未被用户修改的七种热字段写为 `""`。仅限已实测的 BASE_URL、API_KEY、AUTH_TOKEN、CUSTOM_HEADERS 和 DEFAULT_SONNET/HAIKU/OPUS_MODEL；用户自行写入的空串不作为临时字段。`ANTHROPIC_MODEL` 是启动决定项，切换/断开/当前条目编辑后出现明确重启提示。

写入前保存只含字段名和哈希的私有、有界 journal；十秒可见期从实际写入完成起算。延迟删除在投影锁与原生 settings 锁中核对目录 scope、整文件身份/纳秒 revision、目标 preset、projection receipt 和 generation，仅删除本次仍为空串的字段。快速连续切换继承自己的临时字段并撤销旧代次；新原生写入、恢复备份和目录变更取消旧任务。外部编辑包括同字节重写都会撤销 cleanup，不覆盖新 token/model 或无关字段。

重启只恢复可证明的阶段：未写入意图取消；pointer/投影尚不确定时留待检查；写入和 receipt 一致才重新排程；cleanup bytes 已落盘而 bookkeeping 未完成时只补 receipt/journal，不重写 native 文件。锁/验证/写入失败显示本地复核提示。只读状态不创建 native 或私有目录，进程退出清除自己的 timers，journal 留给下次恢复。

原生证据：Linux Claude Code 2.1.302 与正式 2.1.318 npm 原生包，2.1.318 archive SHA-256 `2a4d5e3bd0f5bd2959bb1955bd99ea97f57af162681991dcae00fee82f9d554f`，npm SHA512 integrity 与 registry 核对。所有 home/config/cwd 和推理凭据隔离，官方 HTTPS 地址由本地 fixture 拦截，临时 CA 仅供所启动 child 信任；其他出站通过 tripwire 拒绝。未改系统 trust 或用户配置。

正式 user settings 的常驻 print 与真实 PTY 交互会话证明：直接删除字段会保留旧值，先空串撤销后再删除可保持撤销。`--bare` / `--settings` 常驻模式不代表 user settings 热重读行为。七种字段分别在隔离原生用例验证；显式选定的 ANTHROPIC_MODEL 保留原运行中模型，API 提示重启。交互模式使用同一个已批准合成 API key；切换到新的 API key 还受 Claude 自己的批准机制，不能把 headless key/auth 切换扩张为交互批准已通过。

复现：

```sh
node scripts/acceptance/claude-env-hot-reload.cjs /absolute/path/to/claude
node scripts/acceptance/claude-env-hot-reload.cjs /absolute/path/to/claude --aitool
node scripts/acceptance/claude-env-hot-reload.cjs /absolute/path/to/claude --aitool --interactive
node scripts/acceptance/claude-env-hot-reload.cjs /absolute/path/to/claude --aitool --alias native
node scripts/acceptance/claude-switch-ui.mjs
```

最终真实 AiTool API + Claude 2.1.318 交互验收通过，日志 `/tmp/aitool-20261118-claude-switch-native-final.log`：运行中改回本地官方 fixture、旧 header/auth/default model 撤销、自动清理、快速切回新凭据和 parent shell 不变。explicit startup-model 独立重跑在 `/tmp/aitool-20261118-claude-switch-explicit-model-debug.log` 通过；此前并行运行的 cleanup 超时不计成功，脚本现给原生/投影锁等待独立预算。

18 项新增边界用例覆盖原生 symlink、完整文件 revision、用户空串、scope、preset/receipt、恢复/损坏/redirected journal、before/after-write 崩溃、cleanup 验证/receipt 故障及真实两进程竞争。74 项相关和86项含 profile-bundle 的组合回归通过。旧 bundle 测试保留最终字段不存在的断言，先核对临时空串与 cleanup settled。最终全量 Node 24.22.0：5,069 通过、12 条件跳过、0 失败/取消；前端1,284通过。Typecheck、copy/locale/UI-hardcode/guardrails、production build 与 diff 通过。日志 `/tmp/aitool-20261118-claude-retraction-{final-targets,full-node-final,full-ui,typecheck,checks,build}.log`。

实际隔离 provider API 和 production Dashboard 的初次32张截图覆盖简/繁、明/暗、1440/390 × switching/restart/restart-focused/review；无页面溢出或 browser error。仅为截图冻结 cleanup timer，自动清理由上面的原生验收证明。首次独立复核要求重捕获八张键盘焦点图，其审查不作为通过：随后通过实际 Tab 导航并断言 `:focus-visible`，完整32张同名图重新生成并完成新的完整复核，修复结果见下文。Detector 只运行一次、无发现。物理设备、屏幕阅读器、macOS/Windows Claude 热重读、真实官方账号切换仍未验收。

新的完整复核要求三项修复：连续切换继承旧空串时重新核对完整 native revision/current provider/receipt；单条与组合 profile 保留并显示启动模型的重启证据；通知关闭按钮达到40×40px。三项同批完成，新增外部同字节保存/条目或 receipt 修改后再切换回归；profile/disconnect/bundle 的实际结果路径和恢复 manifest 保留 metadata，重启说明独立于失败 warnings。

最终102项后端组合与63项前端相关回归通过；Node 全量5,073通过、12条件跳过、0失败/取消，前端全量1,286通过。类型、copy/locale/UI-hardcode/guardrails、production build 和 diff 通过；日志 `/tmp/aitool-20261118-claude-retraction-review-fix-{targets,ui,full-node,full-ui,typecheck,validators,build,browser}.log`。原生2.1.318交互自动清理/快速切换在 ownership-fix 日志再次通过。全部32张原图重捕获，追加16张 profile-restart/bundle-restart 的八组合图，共48张；浏览器同时断言实际Tab焦点、40px hit area、完整重启文案及原生外部值不变。没有第二次 detector；同一 reviewer 将三项均判 resolved / ship，最终评分只覆盖这三项，不当作重新审查整页。该 reviewer 总共查看50张图，没有使用替代评分。Fresh documenter 已完成系统/功能事实比对，PRODUCT.md、DESIGN.md 与 sidecar 保持原字节；既有 neutral/radius/Card elevation 漂移仅报告。证据在本地 `documentation-check.md`。

## R1：实际核心 8.0.76 与可选插件基线

新安装 `core-version.txt` 与两个 source-only 插件的 SDK/manifest 统一为8.0.76。普通服务启动不替换已安装核心，也不默认开启插件、continuity 策略、文本替换或 pool TOS pause。SDK 增加其必需的 moego 间接依赖；应用/插件发行版本没有 bump，二进制/构建产物不进入仓库或应用包。

实际 Linux amd64 正式 release：Version 8.0.76、Commit `7df56074`、BuiltAt `2026-11-17T02:10:24Z`，完整固定上游 SHA `7df56074b252384d878ec4fca840552c6fb5236e`。Archive SHA-256 `3cdd1218e8e7566613d98f393e4d9f5fd96043dc0f1cc568358646d3dd9eefd0`，binary SHA-256 `120fe02acee5e338b634057ea420088d17748b2461a23dd2ab77c7bc84ae17ea`；发布包 checksum 已核对。`go version -m` 确认核心由Go1.26.10构建，插件使用同工具链/SDK原生重建。所有 core/config/auths/queue 和推理都在临时目录与本地 fixture 中，所启动 PID 随验收退出。

现有 `proxy-core-smoke.cjs` 完成四协议 JSON/SSE、工具/结果、gzip、取消、ETag stale 拒绝、typed sparse 配置和 RESP bucket 跨 bridge 重启连续性：26次上游调用、26条 records、26个 request ID。取消记录为499。截断的 Claude/Responses 流记failed/502；原生 OpenAI Chat/Gemini 的文本EOF仍可能保持200，不能将所有截断流宣称为统一失败。`proxy-core-drain.cjs` 的 stop/restart/manager 分别通过，usage bridge 贯穿 drain，实际 elapsed约8.3/9.0/8.3秒；已配置 drain 与原默认零的管理合同保留。

新增 `proxy-core-websocket.cjs` 通过实际 public Responses WS 的文本/follow-up、零调用 prewarm、提交前503重试、文本提交后截断不再执行与客户端取消：6次上游调用、6条 records、6个 execution ID、4个连接 request ID。跟随/重试共享request ID，不能靠它去重实际执行。验收脚本现在追踪并终止自己的 WS sockets，按 exitCode/signalCode 回收自己的 child；旧验收残留的临时脚本已回收，不涉及运行中的用户服务。

新增 `proxy-core-protocols.cjs` 通过 native Gemini thinkingLevel、Gemini inlineData → Responses image_generation_call（JSON/SSE，thought image不泄漏）、Claude Schema 从 Chat/Responses 到 output_config.format、异常终止零输出JSON、只有signature的SSE EOF在HTTP提交前返回502、nested/string/no-type错误、真实SSE error event、429整数与HTTP-date Retry-After及随后的零上游调用cooldown。另以两个独立合成 key 验证Claude Thread创建/继续的确切owner；owner401后返回thread_not_found/404，禁止转投另一key，JSON/SSE各通过。22次实际上游调用对应22条记录和22个execution ID。

Management config 只暴露原先提交的 sparse 文档，未配置的有效默认值不能从缺字段直接推断。8.0.76固定源码的TOSPauseWindowConfigurable race回归证明 unset/zero/off等默认不触发pool pause，正duration显式生效；实际配置保留unset。非流式signature-only且无异常finishReason仍可返回200；本次非流式gate用MALFORMED_FUNCTION_CALL，SSE gate用纯signature EOF，保留这个真实边界。

两个最终原生插件构建/实际加载通过。semantic-router验证分类/目标独立计量、显式模型绕过、SSE/工具、递归保护、错误/超时fallback、持久配置、不可用候选与停用。weekly-reset-priority在实际核心中验证reset先后选择、缺quota恢复fill-first、live config停用/重启、停用后quota worker静止，以及保持enabled=true时移走library并reload回到普通路由，重新放回library/reload恢复选择；三次连续实际请求证明每个状态。两插件都未声明scheduler_continuity，因此沿现有能力回退，不借SDK升级自动开启新hook。

固定8.0.76 SDK/source的`-race -count=1`专项补齐continuity候选排除/有界等待/预算收紧/取消/scope authority、active scheduler的disable/reload能力、Claude owner错误、Codex refresh终止/disabled/backoff和bootstrap错误形状。它们是固定源码的进程内fixture证据；没有使用一个真实云账号或新continuity插件去宣称外部core上的waiting已验收。实际二插件的普通fallback与生命周期由上面的native ABI验收证明。

日志：`/tmp/aitool-20261118-core-{smoke,drain-stop,drain-restart,drain-manager,websocket-final,protocols-final,source-gates,owner-refresh-gates,default-gates,pin-targets}.log`；两个最终plugin的`{semantic,weekly}-final-{race,build,abi}.log`。最终插件`go test -race -count=1 ./...`均通过；实际ABI以`-count=1`强制运行。六项Node pin/install/update相关回归通过，新pin后的B阶段全量5,073通过、12条件跳过、0失败/取消，日志`/tmp/aitool-20261118-stage-b-final-node.log`。UI源未随R1改变，保留C1最终1,286项前端全量和构建/复核证据。其他平台的插件ABI、真实OAuth刷新与账单未验收。

新增专项复现：

```sh
node scripts/acceptance/proxy-core-websocket.cjs /absolute/path/to/cli-proxy-api
node scripts/acceptance/proxy-core-protocols.cjs /absolute/path/to/cli-proxy-api
```

原有core/plugin复现命令仍见实施计划，插件路径使用各自build.sh实际输出的library绝对路径。

## T1：统计、会话与状态共用 Antigravity 根目录

`antigravity-discovery.js` 提供带 kind/scope/realpath/readability/completeness 的只读根清单，覆盖 native CLI/app/IDE/Insiders、AiTool 普通及配置环境内的 managed CLI runtime，以及 T3 的 `userdata/providers/antigravity/<profile>/antigravity-acp`。`TOKENTRACKER_T3_HOME` 显式覆盖默认 `.t3`，`GEMINI_HOME` 和原有 Antigravity home override 保留。仅扫描固定层级，profile/scoped environment/root/session 分别有128/64/256/10,000上限；目录使用有界 opendir 而非无界递归。派生 profile 的 realpath 必须处于其配置根与scope内，transcript/SQLite companions仍通过原有读取根校验。

sync、status、CLI Sessions 的列表/读取/内容/FTS都使用相同发现和 native UUID 语义。两种 transcript 名称共用选择；同物理文件的已知拼写保留。同一正式 native UUID 的独立复制不会创建新账本，较长的复制可以提供更新历史，旧 cursor key继续存在而实际 bytes/DB重新核对；短名/未知格式保留路径身份。目录失联、读取失败、上限和被排除的历史根使 inventory 不完整，禁止据此撤回旧贡献。扩展/复制/失联/恢复不会替换共享队列或其他来源前缀。

完整 transcript 包含重复 step snapshots，按最后快照及原生 step 顺序读取，只对完成的 planner step计量；后续改写或重复快照走原贡献更正，不二次累加。Extractor revision 由2变3；失败不提交cursor，legacy普通日志保留原读取方式。AGY sidecar性能 scanner仍属A2，未为T1凭空注册或改写其他sidecar。

Native title/preview/workspace summary按当前UUID就地查询，SQLite/WAL/SHM/journal加入读取依赖和cache revision；标题延迟写入可见，越界伴随文件拒绝。T3 ACP和新增IDE来源保留只读、不生成错误的CLI resume命令；AGY删除总体仍由原blocked合同保护，D1不会自动开放T3/IDE。

Windows使用已有WSL模式的passive union发现。status所有WSL安装探测改为passive：只列发行版，只有fresh snapshot明确Running才允许whoami；Stopped/未知状态不会执行进入该发行版的命令，native-only不探WSL。读取失败保持历史；未执行真实Windows/WSL/AGY CLI。本项对这些平台的证据是模拟命令/目录合同，实际平台仍待验收。

125项相关后端回归通过，涵盖目录override/固定深度/边界/符号链接、scope runtime、两种文件名、完整快照去重和损坏历史、较长复制与原账本/reader一致、旧根失联恢复、title/cache、reader和WSL/install/status/operations。追加本地FTS启用/查询/关闭验证后8项T1专项通过。全量Node24.22.0：5,083通过、12条件跳过、0失败/取消；guardrails和diff通过，日志`/tmp/aitool-20261118-{agy-discovery-regressions,t3-fts-targets,t3-full-node,t3-guardrails}.log`。未改Dashboard，沿用既有前端/设计系统，不将旧截图当成新增UI验收。

`scripts/acceptance/agy-discovery-sync.cjs` 使用原生schema SQLite+protobuf与隔离HOME，执行两轮真实CLI sync、真实CLI Sessions列表/read及status：native旧账本、同UUID复制、独立T3 profile、完整/legacy siblings与物理alias共存，共2个逻辑会话/30 AGY tokens，加其他来源哨兵总39；第二轮追加0字节、旧cursor与前缀不变，自动上传关闭。A1的既有两轮sync脚本也在新发现模块下通过。日志`/tmp/aitool-20261118-agy-discovery-{sync-final,existing-sync}.log`；该脚本验证本地原生格式及AiTool流程，不冒充真实AGY云调用。

```sh
node scripts/acceptance/agy-discovery-sync.cjs
```

## S1：公开多 forge Skill 仓库

`skill-repository.js` 将 GitHub、GitLab、Gitea、Forgejo 来源统一为 forge/host/namespace/repository/ref/directory/commit。旧 GitHub ID、安装目录、备注和分发意图保留；其他 forge 与主机端口有独立来源身份及安装目录。完整 URL、多级 GitLab namespace、含斜杠的 ref 与子目录、根 Skill 和 GitLab 分页均经相同适配器处理。发现、README、下载和更新先固定 commit；公开请求不附带任何登录 token。下载仍有时间、响应/累计字节、树与文件上限，暂存成功后重新检查 registry、来源、目标意图和外部修改；更新、共享交接及恢复保留旧合同。

本次续接核对 Codeberg 的正式 Swagger，修正 Gitea/Forgejo 的单 commit 路径为 `git/commits/{ref}`；旧路径在 Codeberg 的实际公开请求返回404。Gitea tea commit `397e6300ec93937b7745ebcc19b95ca9cb30568b` 的388个条目/8,992字节 README，以及 Codeberg Documentation commit `b8e1887df82dd0adcc5f9cd7ac504e3fc8be3e63` 的249个条目/4,739字节 README 均通过同一适配器读取。GitLab CLI commit `2b5d4bcb95432a7502d413b96ad78efa47e037f9` 的2,486条目/14,112字节 README 通过有界分页。此主机对部分站点的 Node fetch 连接失败，后三项公开 HTTPS 验收使用注入的 Python urllib transport；未将 transport 替换写入产品。上个会话已经验证 GitHub 公开 commit/tree/README；本次另有一次 GitHub README 网络失败，不能当作新增成功。fixture 覆盖四 forge、端口、分支、二进制、分页/大小/超时/重定向、不可变 commit、来源变更、卸载/分发并发、恢复和外部 receipt 边界。

S1 快照的 Node24.22.0 全量：5,095通过、12条件跳过、0失败，日志 `/tmp/aitool-resume-s1-node.log`。前端稳定源码的全量1,291通过、171测试文件通过，日志 `/tmp/aitool-resume-s1-ui-full-final.log`。首轮同时执行测试和修改源文件的前端运行有超时/旧模块失败，不计通过。最终安装错误翻译/ARIA和commit字体修正后的96项后端合同与20项前端相关测试通过；类型、copy/locale/UI-hardcode/guardrails、production build和diff通过。最终相关日志 `/tmp/aitool-resume-s1-{contracts-final,ui-targets-final,score2-checks,score2-build}.log`；没有将先前全量宣称为最终小修后的重跑。

`scripts/acceptance/skill-forges-ui.mjs` 使用真实鉴权本地API、独立HOME、原生Skill目录和production Dashboard。80张最终截图覆盖简/繁、明/暗、1440/390 × 来源/托管错误/保存中/已保存/安装错误/已安装/Tab焦点/发现错误/折叠错误/重试成功，共305次fixture仓库请求，0浏览器错误。安装失败不创建registry行，安装→更新→卸载→恢复保留最新commit和targets；折叠来源管理后仍显示未知/部分发现及重试，失败不冒充正常空列表。

独立完整复核要求所有仓库错误本地化，以及发现失败在折叠后仍可见；两轮修复评分最后将两项均判resolved / `disposition: ship`，此评分只覆盖该修复清单。机械detector在本次续接运行一次，无发现，没有随评分重跑。Fresh documenter检查源与最终截图，commit的mono规则已补齐，PRODUCT.md、DESIGN.md和sidecar原字节保留；既有neutral/radius等漂移仅报告。截图、复核、评分与文档证据位于本地 `.impeccable/review/20261118/skill-forges/`。物理手机、屏幕阅读器、登录/私有forge、其他平台的原生投影未验收；首版只支持公开HTTPS。详见 [仓库来源与恢复](skills-repositories.md)。

## K2：Kimi 原生运行选项

鉴权 GET/PUT `/api/provider-switch/kimi/runtime-options` 与 inline editor 直接管理当前原生 `[thinking]` / `[secondary_model]`，独立于供应商预设和 OAuth。revision 含 scope、路径、文件身份、纳秒时间与完整文本；原生/投影锁、当前目录重验和恢复事务保护保存。共用 K1 引用检查已包含主模型思考及子代理继承 effort；未知字段、providers/models 和凭据保留。关闭思考保留 effort，恢复继承只清除 owned 字段。`KIMI_MODEL_THINKING_EFFORT` 仅暴露是否覆盖，不返回原文。官方 schema 证实 OpenAI 思考模型关闭须声明 `off_effort`，模型事实、写入校验和界面均据此限制。

页面已有未保存保护覆盖应用、路由及目录切换；外部冲突保留 draft，撤销后显式 reload。读/写分别显示 loading/saving，用途输入具有可见本地化 label，空池及无关闭能力说明就近显示。详见 [操作与恢复](kimi-runtime-options.md)。

Node 24.22.0 相关后端45项通过；初次全量5,100通过、1项既有Command Code失败、12跳过，该文件隔离69项通过，随后全量重跑5,101通过、12跳过、0失败（`/tmp/aitool-resume-k2-full-node-final.log`）。没有修改该Command Code代码或测试，不宣称修复。前端最终复核小修前全量1,294通过/172文件；小修后相关20项通过。类型、copy/locale/UI-hardcode/guardrails、production build与diff通过（`/tmp/aitool-resume-k2-review-fix-checks.log`）。

官方Linux Kimi 2.6.2 release/checksum 已核验，归档 SHA256 `4674a0f54c055336b497bab1502684c718819e7896cb895a2999f5dcc3960387`。隔离HOME中经 AiTool 保存的pool、disabled thinking和reset均被实际CLI成功加载，各只执行一次loopback fixture inference，凭据保留；不包含真实账号/模型调用。复现脚本 `scripts/acceptance/kimi-runtime-options.cjs`。

真实鉴权运行API与production Dashboard取得128张最终截图、56次GET/PUT、0浏览器错误（`scripts/acceptance/kimi-options-ui.mjs`）：简/繁、明/暗、1440/390覆盖loading/pool/disabled/invalid-pool/empty-purpose/unsaved/saving/saved/conflict/focused-conflict/reload/inheritance/actions/keyboard/off-unavailable/empty-pool。focused captures展示滚动区下部恢复和操作；普通手机顶部截图不声称展示所有footer。独立完整复核提出可见用途label与GET误报saving，两项已修复并评分resolved/ship，该verdict仅覆盖修复清单。detector一次无发现未重跑；fresh documenter核对全部128文件及代表渲染，无新增系统冲突，既有radius/neutral/Card文档漂移仅报告。证据保留本地 `.impeccable/review/20261118/kimi-options/`，PRODUCT/DESIGN/sidecar保持原样。Windows/macOS原生CLI、真实账号、物理手机、屏幕阅读器待验证。

## A2：Antigravity 原生会话性能

`antigravity-session.js` 注册 AGY scanner，sidecar v35 重建派生 metrics，不改原贡献账本/队列。T1 的 native/T3/managed 发现、物理与逻辑身份继续共用；原生 UUID 的 CLI/T3 副本选一次，Insiders 独立。A1 generation/model/usage decoder 保持 field-21 优先、角色别名和独立 text/reasoning token 列；正文 output 中 reasoning 的 informational subset 不再加一次。重复 step 快照共用 latestSteps，速度按原生 response ID + step 顺序合并，usage 保留已完成 step 的原合同。

固定 timing 来源 Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6` / `1549ccf7436f`：CortexStepMetadata 1/6/7 为开始/首内容/完成，9.11 为 response 身份。只把 revision 一致的最新 DONE transcript 视为完成凭据；失败/取消/未完成、缺失或倒序时间及模型冲突不生成速度。速度仍用会话既有 200 输出 tokens / 1 秒门槛，TTFT 样本独立。显式零等待保留为零，缺失/非数值/负值不制造零。原生性能和完成 step 的 usage 一起按日期裁剪、per-model 汇总；active_ms 单独按事件时间计算。不证明账号/供应商身份，不加入 Proxy 供应商排行；编辑/重试指标明确尚未提取。

读取逐路径重验 root、transcript、DB/WAL/SHM/journal 与 summary。私有临时数据库视图保持原生目录零 query-side WAL/SHM 写入，0700/0600 并在失败时清理；复制总量 512 MiB/会话、transcript 128 MiB / 200,000物理记录 / 100,000step。SQL materialization 前检查 100,000行 / 24 MiB metadata，输出上限64 MiB、传递15秒查询预算；共用 Node fallback 的超时中断未单独验证。SHM read marks 只取身份/大小，实际内容由 DB/WAL 纳秒 revision 判断。未完成 JSON、外部改写及读取失败保留最近完整 sidecar 并设置持久重试 marker。正文和工具参数随物理行解码即丢弃；response ID 不写 sidecar。详见 [来源、样本与缓存](antigravity-session-performance.md)。

A2 初始稳定快照 Node24.22.0 全量5,116通过、12条件跳过、0失败（`/tmp/aitool-resume-a2-full-node.log`），前端全量1,297通过/172文件（`/tmp/aitool-resume-a2-full-ui.log`）。之后 native preflight 内存预算 guard 的最终63项相关后端通过，包含实际SQLite/WAL、三消费者用量一致、两轮sync队列字节不变、T3/Insiders、summary变更、路径冲突、私有副本清理与范围。最终汇总说明及零值边界修正后33项相关前端通过；类型、copy/locale/UI-hardcode/guardrails与production build通过。全量结果不冒充最后小修后的重跑。相关日志 `/tmp/aitool-resume-a2-{contracts-final,review-fix-checks,final-ui-contracts,final-copy-build,final-build}.log`。

真实 local analytics API + production Dashboard 与隔离原生SQLite/transcript/Claude metadata fixtures 完成88张最终截图、48次API调用、0浏览器错误，原72文件同路径覆盖并加入summary-help/mixed-summary。覆盖简/繁、明/暗、1440/390 × loading/ready/summary-help/detail/keyboard/mixed-summary/unknown-timing/first-only/refresh-error/retry-success/filtered-empty；每个PNG解码/尺寸及contact sheets已验证。混合样例原生250tok/s + 估算100tok/s 的加权汇总为142.9tok/s。初次runner误把缺失Vercel脚本返回HTML、对带旧数据的refresh错误等待初次加载标题，均修正fixture后再验收；不把失败runner记作产品验收通过。复现 `node scripts/acceptance/antigravity-performance-ui.mjs`。

独立完整复核指出汇总的旧估算title/ARIA与全会话scope说明不适用原生日期样本，两项已修正并评分resolved/ship；此verdict只覆盖两项修复及直接回归。方法按有效贡献样本识别native/estimated/mixed，范围帮助区分原生所选日期与其他工具的完整会话。detector一次无发现未重跑；独立文档比对保留PRODUCT/DESIGN/sidecar及既有漂移。最后数字边界补充后，同一88路径重新构建/拍摄，reviewer复验两项仍resolved/ship，documenter核对零值、全部88文件和最新source/build hashes，无新增系统矛盾。证据仅在本地 `.impeccable/review/20261118/antigravity-performance/`。本次没有官方AGY真实推理、账号/额度查询、macOS/Windows客户端、物理手机或屏幕阅读器验收；native-format fixtures不冒充这些实机证据。

## U1：同模型原生供应商性能

Proxy → 请求汇总和日志之间增加默认折叠的性能比较。展开后沿用既有日期/返回模型/provider/客户端密钥/上游/结果筛选，读取本地 metadata；不启动模型、登录或供应商额度请求。每个来源显示中位 TTFT、逐请求解码 TPS 中位数、有效样本和尝试数，以及互斥的失败/取消数、请求/返回模型差异。速度至少需要 100 个安全整数输出 tokens 和实际正解码时长；没有另加 100ms 门槛。短输出可保留 TTFT，缺失/倒序/失败/取消计时不制造速度。

最终来源 ID 将 provider、source hash 和 native auth_index 一起做不透明摘要。同一密钥用于不同原生地址/代理时，两个来源、备注和中位数保持独立。只有 hash 的旧记录单独显示指标但不参与供应商排名；只有 index/未知来源/未知模型同样不排名。已证明来源先于未排名观测排列，避免旧记录的高速度成为视觉上的最快供应商。列表和选中详情来自同一次读取快照；每页 20 组及 20 条样本，详情不含正文、原始密钥或完整 native index。筛选改变隐藏旧范围；同范围刷新失败保留结果并提供重试，隐私模式遮罩可见身份。说明见 [provider-performance.md](provider-performance.md)。

reader 最多扫描 4,096 个目录项、最近 14 个日文件、64 MiB 原始数据、100,000 条保留观测及每条 256 KiB；读取最新尾部，缓存只保留过滤/备注/计时白名单。inode/纳秒签名校验外部变更；即使 JSON 可解析，未换行的物理记录仍待提交，不缓存竞态/待完成尾部。范围越过保留历史、达到上限、坏记录或部分读取时显式说明覆盖限制；空样本不证明供应商不可用。

U1 初始稳定快照全量后端 5,130 通过、12 跳过，前端 1,305 通过/173 文件；其后单次样本 TTFT 标签及源分组修复后的工作目录全量后端 5,143 通过、12 跳过、0 失败，日志 `/tmp/aitool-resume-u1-review-full-node.log`。这个工作目录数量包含 12 项正在开发、尚未提交的 U2 后端合同测试，不表示 U2 已完成。最终相关前端 47 项通过，包含 hash-only 旧记录可见且不排名的回归；类型、copy/locale/UI-hardcode/guardrails、production build 通过，日志 `/tmp/aitool-resume-u1-review-{final-ui,types,copy,locale,hardcode,guardrails,final-build}.log`。独立修复复核另重跑 14 项 U1 backend/API 合同并通过。

最终 112 张截图保持相同文件矩阵：zh/zh-TW × light/dark × 1440/390 × 14 状态，height 1200。实际生产 Dashboard + 本地性能 API 104 次读取，management HTTP client 131 次读取隔离的原生备注 fixture，浏览器错误为零；日志 `/tmp/aitool-resume-u1-browser-final.log`。包括折叠、加载、排行、实际 Tab/Shift+Tab 的可见焦点、详情/分页、旧记录不排名、未知/短输出、受限范围、错误/重试、空和隐私状态。供应商第二页的内部滚动明确聚焦独立 legacy 行，原生详情仍是 25 次尝试、23 个速度样本、1 失败及 1 取消。

detector 一次检查面板目标，结果 `[]`，未重跑。首个独立审阅因工具 50 张图片上限失败并被替代；替代审阅要求补齐真实键盘焦点，重拍后进行了新完整审阅。完整审阅通过 32 图板查看全部 112 状态，另查看 16 张原尺寸图片，指出一项来源合并问题。修复后的独立 verdict 只评分该项：resolved / ship；直接查看 24 张新排行/供应商第二页/详情，并独立核验全部 112 文件的 SHA、PNG CRC、完整解压和尺寸。它不冒充新的全界面审阅或 U2 完成证据。独立文档比对确认 guide/PRODUCT/CLAUDE 与实现一致，保留 DESIGN/sidecar 和既有漂移，没有新增系统规范。证据只留本地 `.impeccable/review/20261118/provider-performance/`。没有真实供应商/核心推理、账号、账单、物理设备或屏幕阅读器验收；U2 的真实隔离核心工作另行记录。

## U2：确切原生来源的固定任务检查

实现说明见 [固定任务指南](fixed-task-checks.md)。新增四项有界行为检查、五分钟一次性预览、strong 原生 revision 和 group/key/model 身份重验。公开核心不提供固定 auth 的 HTTP inference，因此每次 invocation 单独启动私有外部核心，只带确切选定凭据/映射/相同 native auth index，禁重试、bootstrap retry 和插件。结果只存事实，RESP execution receipts 向已有 usage bridge 去重一次；不保存 prompt、回复或工具参数。后台队列跨进程串行、最多四项活动任务；取消、服务退出与 IPC 断线清理所启动进程。native config/default credentials/已安装 binary 均不替换。

核心验收使用官方 Linux CLIProxyAPI 8.0.76 临时 release binary，archive SHA256 `3cdd1218e8e7566613d98f393e4d9f5fd96043dc0f1cc568358646d3dd9eefd0`、binary SHA256 `120fe02acee5e338b634057ea420088d17748b2461a23dd2ab77c7bc84ae17ea`，命令见 guide。最新 `/tmp/aitool-resume-u2-native-selection.log` 验证四任务/六次调用、两个工具往返、每次独立核心与后台 worker 的六次计量、不同 response model、准确保留 native index、备用 key 调用 0；实测 `X-Client-Request-Id` 不保留，所以不用于关联。还验证缺失 usage 全零 receipt 保持 tokens/费用未知、HTTP 失败、超时、实际后台取消、服务关闭、拒绝关闭后新预览、IPC 断线结束 worker 且其临时核心目录清理。

U2 稳定快照 Node 24.22.0 全量后端 5,148 通过、12 条件跳过、0 失败（`/tmp/aitool-resume-u2-final-full-node.log`）；相关 27 项固定任务/费用合同通过。前端全量 1,314 通过/175 文件（`/tmp/aitool-resume-u2-full-ui.log`），日期显示和默认费用修复后相关 49 项通过；类型、copy/locale/UI-hardcode/guardrails、production build、diff 通过。实际 API 浏览器首轮暴露默认 pricing reader 漏传路径，而注入 pricing 的单测没覆盖；已修复、补上默认快照回归，并保留内部故障状态，不让后续 worker done 覆盖成成功。最终后端全量包含这两项回归。

生产 Dashboard、实际本地鉴权 API 与真实核心的最终 168 张截图覆盖简/繁、明/暗、1440/390 的 closed/loading/empty/ready/keyboard/selection/preview/queued/running/passed/model difference/call details/conflict/conflict retry/mismatch/missing usage/HTTP failure/canceled/read error/retry/privacy。请求统计为 1,780 次实际 API 调用、64 次 loopback 模型/工具 fixture 调用、0 browser errors（`/tmp/aitool-resume-u2-browser-final.log`）。原生 config 冲突与恢复通过实际核心 YAML API；仅在隔离结果目录暂时隐藏/恢复已生成事实文件以验收八种 empty 状态。详情截图滚动到所选结果和调用列表，而不是用手机顶部截图声称展示下方计时。首轮 144 张截图验证行为后补齐这些 focused/empty/conflict 证据；不把失败的价格/fixture YAML 调试运行当作通过。

主代理通过 24 张图板查看所有 168 状态，PNG CRC/完整解码/尺寸与 SHA 校验后生成本地 build/source snapshot。Detector 对该面板仅运行一次，结果 `[]`；独立完整界面复核随后提出 F1 到期时间为“—”、F2 预览未展示四项具体检查两项 P2；主代理按两项范围修复并重建、重拍同一 168 路径。最终相关前端 50 项通过，review-types/copy/locale/UI-hardcode/guardrails/build 全部通过。最新实际浏览器验收为 168 图/1,752 次鉴权 API/64 次 loopback fixture 调用/0 错误（`/tmp/aitool-resume-u2-review-browser.log`），旧 1,780 次统计是修复前有效矩阵。最新 preview 展示真实数字 epoch 的本地化截止时间、版本 1、四项判定标准与每轮 1/1/2/2 调用上限；未知检查集拒绝运行。复核者在先前 40 张视图之后直接查看 8 张新预览（总数 48），独立核验源/构建 hashes 及所有 168 文件，评分 F1/F2 都 resolved / ship（`fix-verdict.md`）；这是两项修复的 verdict，不冒充新全界面审阅。原图板/构建快照保留在本地 before-fixes/。独立文档比对核对实现的启动时历史保留策略（20 个既有终态加最多 4 个活动任务，完结后可达 24）与本地 token 的 header/cookie 两种传递方式，guide 已据此改正文案。上述全量统计不包含随后开发中的 L1 改动。所有影像证据仅留本地 `.impeccable/review/20261118/fixed-task/`。没有真实供应商模型推理/账单/账号、macOS/Windows、物理手机或屏幕阅读器验收，不以本地 fixtures 替代。

U2 独立文档比对最终核验 24 图板、8 张原尺寸图片及全部 168 PNG/源与构建 hashes，两项 guide 表述修正已核对，无剩余实质 U2 文档遗漏。DESIGN/sidecar 与既有 inventory 漂移保留，报告 `.impeccable/review/20261118/fixed-task/documentation-check.md`（21:00:30 UTC）。普通本地 `dev` 提交不含正在实施的 L1 或本地影像证据，不推送或发布。


## L1：独立原生命令库与有条件分发

Provider Switch → Skills 增加独立命令库，使用所选配置目录的私有 `commands.json`。新建、保存与原生全文导入只改本地库，targets 默认空；分发必须另行预览每个具体原生文件后应用。CLI 源文件、正文和原生字段不执行，也不进入统计/上传。命令列表 128 项、单体 100,000 UTF-8 bytes、store 4 MiB；有界原生发现和预览带来源身份、SHA、scope、强 store revision 和过期时间。

Claude、Pi、OpenCode、Gemini、Qwen、Droid 各保留真实参数与路径合同；Codex 的过时 custom prompts 不投影，也不替换为全局 AGENTS。Pi 的默认值/切片和 OpenCode 的最后位置参数吞余参语义不能机械跨客户端转换；原生控制字段和执行插值同样在不能保真时拒绝跨客户端分发。未变的原生文件回到同一客户端时保留 BOM/CRLF 原 bytes，编辑保留未知 frontmatter/TOML 字段。Gemini 每个路径段不得超过其 loader 的 50 字符名称边界；Qwen/Droid 在无根映射的自选配置目录下明确不可用。

本地保存保留原分发 targets；选择 targets 后单独预览 create/adopt/update/keep/remove/restore。原文采用、重命名、停用与恢复共用私有 durable manifest 和逐文件锁；原生预览/导入重验来源身份与内容；导入后保留库内快照，apply 重验目标身份、内容、mode、scope、库与预览 revision。原生/SSOT 写入失败进行有条件回滚，外部修改保持不变并保留 recovery-required。最近 20 个终态记录之外，仍保留未解决记录与被采用原文引用的备份。加密备份移除机器来源、targets 和 ownership；destination 的已有分发 receipt/恢复边界在同一 command 锁内保留，验证不通过时不先替换其他 store。详情见 [命令库指南](command-library.md)。

Node 24.22.0 的 L1 稳定源码全量后端 **5,164 通过、12 条件跳过、0 失败/取消**（`/tmp/aitool-continue-l1-full-node.log`）。前端初次与后端并行时两条既有 timing 测试超时；减少 worker 并独立重跑后 **177 文件、1,322 项全部通过**（`/tmp/aitool-continue-l1-full-ui-final.log`），未放宽断言。TypeScript、copy、locale、UI hardcode、guardrails、production build 均通过。本地化 validator 为七个 CLI 产品名增加精确 key allowlist，简/繁各 **4,341 个 key 完整覆盖**。这些 L1 全量统计不包含随后独立开发的 O1 文件。

固定 Pi `96667f342a8da98ec7969caee7f920ace104436f` / OpenCode `44b6938b2ad2895bdd89d5d5cf753fb01ca8e3dd` 参数函数与本机 Gemini `FileCommandLoader` 的七项原生合同探针通过（`/tmp/aitool-resume-l1-native-contracts.log`），包括 Pi 默认值/转义、OpenCode 余参与自动附加、Gemini 嵌套 colon 名称。没有执行这些原生 CLI；探针仅运行固定源码参数函数和隔离目录中的已装 Gemini loader。Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6` 的命令/导入惯例适配保留 MIT attribution。

生产 Dashboard + 实际鉴权 command handler + 隔离原生目录的最终 **184 张截图**覆盖简/繁、明/暗、1440/390 × 23 状态；**328 次实际 API 请求、0 浏览器错误**（`/tmp/aitool-continue-l1-browser.log`）。断言覆盖未展开零读取、本地导入不分发、原生参数、外部修改阻止、CAS 草稿保留、页面离开确认、停用、CRLF 原文与 0644 权限恢复、多阶段失败回滚及显式恢复。旧截图在恢复后的 history refresh 完成前拍摄，新完整独立复核之前已修正脚本等待条件并重跑全部同名路径；不把旧八张 recovered 图作为完成证据。

机械 detector 对该面板仅运行一次，结果 `[]`（`/tmp/aitool-resume-l1-detector.json`）。首个独立复核的 disposition 为 `recapture`，只确认八张 recovered 捕获尚在 busy；新鲜上下文随后检查全部 23 图板、代表性原尺寸图、八张最终 recovered 和八张 keyboard，独立核验全部 184 PNG 的 SHA/CRC/解码/尺寸、14 源文件与 533 个 build 文件，完整 disposition 为 **ship**，material_fixes 无。报告与 before-recapture 证据仅保留本地 `.impeccable/review/20261118/commands/`。独立文档比对另行补记；物理手机、屏幕阅读器、实际 Pi/OpenCode/Qwen/Droid CLI 命令调用及真实用户原生目录未验收。

L1 独立文档比对核验源码、全部图像/构建 hashes、23 状态矩阵与记录输出，确认 guide/PRODUCT/CLAUDE/index/notices 与实现一致。实施记录已明确区分“原生预览/导入验证 live source”与“导入后 apply 验证库内快照、目标和预览”，没有改变实现。现有 DESIGN/sidecar 漂移保留；报告 `.impeccable/review/20261118/commands/documentation-check.md`。本包普通本地 dev 提交仅包含 L1，不包含 O1 草稿和本地影像，也不推送或发布。


## O1：Ollama Cloud 独立账号与显式额度查询

`ollama-cloud-quota.js` 统一解析正式 `https://ollama.com/api/balance`，并通过 `provider-switch/plan-quota.js` 同时供本地用量上限页和供应商条目使用。只接受 exact HTTPS 云 host、无 URL 凭据/非标准 port；local Ollama、相似域名、子域名及 path 中的 host 均不匹配。当前 included USD/period、旧版未知时长 session/weekly、另购 USD 分开；显式零保留，缺失字段不补零，没有套餐时不制造窗口。401/403 分别是凭据拒绝/账号暂停；HTTP/未知 schema/上限失败没有 response body 回传。单请求 15 秒、JSON 512 KiB，外部取消传到 transport。

Usage Limits → Cloud plan accounts 明确验证保存和显式查询，展开/status 仅读本机元数据。`cloud-plan-accounts.json` 随已选 provider-switch root 隔离，32 账号/512 KiB、目录 0700/file 0600、拒绝 ancestor/file symlink/special file；读前后核对 inode/大小/纳秒时间。strong revision 绑定 root、file identity、bytes，验证请求之后仍在锁内核对 scope/CAS；外部改写或切目录阻止旧凭据结果提交。64 项本机 cache、60 秒成功 TTL、各两项 query/validation 并发；失败保留上次有效额度并跨页面重开显示过期，显式成功查询清除该标记。账号移除/Key 更新清缓存并取消在途 query，失败保存明确提示重新读取确认，刷新不替换编辑器原 save revision。账号登录 store 不进入便携加密备份或统计/上传。

Claude/Codex/Gemini/Kimi 的正式云条目有单独查询按钮，专用 `/api/provider-switch/ollama-quota` 需要 local auth 与该行强 revision，使用该行 Key；成功响应前重验最新所选根和凭据。列表与旧 `/quota` GET 不发 Ollama 请求。所有新账号/查询接口均鉴权、no-store。协议核对固定 cc-switch `09678477ec19947f1ea67966a49271a1dddd308c` 与 Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6`，保留 MIT attribution。具体来源和合同见 [Ollama Cloud 指南](ollama-cloud-quota.md)。

Node 24.22.0 最终全量 **5,177 通过、12 条件跳过、0 失败/取消**（`/tmp/aitool-continue-o1-final-full-node.log`）；相关后端 28 项覆盖金额/旧窗口/缺值/域名、auth/scope/强 revision、权限、logout/在途/外改/过期缓存（`/tmp/aitool-continue-o1-final-contracts.log`）。前端全量 **179 文件、1,331 项通过**（`/tmp/aitool-continue-o1-final-full-ui-passed.log`）；旧 LimitsPage 的单元容器是普通 MemoryRouter，已将独立 cloud 组件按该父页面 suite 的既有方式隔离，真实 data-router 草稿保护仍由专项与浏览器覆盖。随后改正原生供应商冲突恢复文案，30 项相关前端通过（`/tmp/aitool-continue-o1-last-ui.log`），不是新的全量计数。类型、copy/locale、UI hardcode、guardrails、最终 production build/diff 均通过；简/繁各 4,389 key 完整本地化。此前成功全量和首次缺少 data-router 的失败不冒充这次通过结果。

最终生产 Dashboard + 实际鉴权 HTTP handlers + 隔离私有账号 + loopback 正式响应 fixtures 的 **192 张截图、128 次真实本地 API 请求、88 次模拟上游请求、0 浏览器错误**（`/tmp/aitool-continue-o1-final-browser.log`），覆盖简/繁 × 明/暗 × 1440/390 的 24 状态，包括重新打开过期账号不发云查询。正常/旧窗口/零/无套餐/过期/未知/dirty/保存/冲突/移除/键盘及供应商 own-key 状态都有检查。第一次 184 图矩阵之后补齐 cache failure 的跨页面状态；供应商照片改为完整名称加自然滚动偏移，移除完成等待内容和 paint 稳定，旧图/构建记录留 before-final/。最终强 stale 时间断言拒绝只有泛化段落的替代证据；主代理已查看首轮 12 图板和最终全部 8 reopened 原图、供应商聚焦/移除图片，PNG/SHA/解码与源码/构建快照保留本地 `.impeccable/review/20261118/cloud-plans/`。

机械 detector 对四个 UI 目标仅运行一次，结果 `[]`（`/tmp/aitool-continue-o1-detector.json`）。新鲜上下文完整独立复核 disposition 为 **ship**，material_fixes 无；独立核验 192 PNG 的 SHA/CRC/完整解码/尺寸、16 个源文件和 537 个生产 build 文件，并查看全部 24 图板与代表性原图。独立文档比对发现 guide 对周期开始时间的展示描述不准确，现明确开始/结束都保留、界面只显示结束/重置时间；没有修改源代码。报告留本地 `finish-review.md` 与 `documentation-check.md`。没有 Ollama 真实账号/账单/余额、物理设备、屏幕阅读器或其他平台的凭据权限验收；本机 fixtures 不替代这些证据。普通 dev 提交不推送或发布。

## Q2：千问控制台 Token Plan

`qianwen-plan.js` / `cloud-plan-http.js` 按固定 Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6` 实现正式设备 PKCE 授权、console token mint 和 QIANWENAI usage query。随机 client ID、S256 verifier 和固定 HTTPS issuer/审批 host 防止串用登录；回归直接比较发出的 challenge 与 verifier 哈希，兼容原生大/小写凭据及 HTTP 400 登录状态文本。Native access 没有 refresh token；缺身份/expiry 保持未知，月窗口不制造 30 天周期，原生 0–1 used fraction 只转换一次。详见 [指南](qianwen-token-plan.md)。

账号与 O1 共用兼容 v1 的 scoped 私有 store，Qwen 凭据、设备授权与 API/模型/RAM Key 分开，不扫描或覆盖现有 Qwen CLI 登录。Device polling 在显式启动之后由服务端进行，status 只读本机；待授权取消、logout、scope/store 改变与 shutdown 阻止旧 grant 写回。锁内保存开始后返回 busy；已完成 flow 的旧 inventory 也要重验当前 store revision。官方 grant 保存后仍需显式查询额度，手工 console token 则在保存前验证。过期与失败保留带时间的 last-good，轮换/删除取消旧查询。所有新接口 local auth/no-store，凭据不进便携备份、analytics 或上传。

界面沿用 Cloud plan accounts disclosure、共享 Select/Input/Button；按服务编辑并保留原始 revision。官方授权页、等待/取消/已授权保存、未知结果重查、denied/expired、身份与 expiry、不同原生窗口就近显示。首次浏览器验证发现 busy 导航确认连“继续编辑”也被禁用；共享 ConfirmModal 增加可选 `cancelWhileBusy`，仅草稿导航保护开启，让用户返回取消登录而不能提前放弃正在执行的 mutation。新增实际 data-router 交互回归验证此路径。

当前 Node 24.22.0 全量 **5,191 通过、12 条件跳过、0 失败/取消**（`/tmp/aitool-q2-solo-two-node.log`），其中含独立未接入 B1 的 4 项 protocol fixtures。前端 **180 文件、1,336 项通过**（`/tmp/aitool-q2-final-full-ui.log`），最新相关 14 项与 backend 38 项也通过。类型、copy/locale/UI-hardcode/guardrails 与 production build 均通过；简/繁各 4,419 key 完整覆盖。初轮全量中的两个文件重写断言依赖同 tick 更新时间，现显式跨过文件系统时间粒度；notify marker 曾在子进程写入前被读成空文件，等待 helper 现等待内容并保留超时空文件以继续拒绝非预期执行。原断言未放宽，三文件独立提交 `d03225a`，专项 4 项通过。并行全量另出现既有 FTS worker 时序失败，独立两个 worker 全量通过；不把失败日志当绿色结果。

最终生产 Dashboard + 真实鉴权 HTTP handlers + 隔离账号/正式响应 fixtures 完成 **184 张截图、223 次鉴权本地请求、168 次 loopback 上游调用、0 浏览器错误**（`/tmp/aitool-q2-browser-final.log`），23 状态全部覆盖简/繁 × 明/暗 × 1440/390，包括 pending 导航保护、键盘焦点、锁内 saving、取消/denied/expired、grant 保存、显式 query、原生窗口/零/未知、跨页面 stale 与 CAS draft 保留。最初 focus/导航弹窗调试失败未算通过；最终同名捕获全部重跑。主代理已查看全部 23 图板；全部 PNG 的 SHA/CRC/完整解码/尺寸及 15 源文件、537 production build 指纹匹配。机械 detector 对四个改动目标仅运行一次，结果 `[]`。新鲜独立完整界面复核 disposition 为 **ship**，material_fixes 无；独立文档比对核对 guide/PRODUCT/CLAUDE/index/notices、四图板与六原图，并直接验证最终状态修正，**比对完成，无剩余实质文档遗漏**。此文档代理使用 degraded 角色合同进行独立委派比对，没有重复完整图像审计或测试，既有 DESIGN/sidecar 漂移留存。证据留本地 `.impeccable/review/20261118/qianwen-plans/`，不进入提交。没有真实 Qwen 授权、套餐余额/账单、物理设备或屏幕阅读器证据；控制台响应 fixtures 不替代这些待验收项。本包普通 dev 提交不推送或发布。

## B1：千帆个人 Token Plan

独立 `qianfan-plan.js` 使用 Magpie 固定 `81c666e1c23ec2ca550bd404a0d7891a862569c6` 的两个百度控制台资源/额度包端点，私有账号扩展已有 scoped `cloud-plan-accounts.json`。用户明确提供 Cookie 请求头值，不扫描浏览器或转用模型/RAM Key；仅显式验证和查询访问官方控制台。月资源、赠送、购买和促销包逐条保留金额、状态、有效期与可用性，不相加成月剩余。零、未知与极小非零值分别显示；每个原生列表最多 64 项，分页未完成不报告完整余额。

续期 Cookie 保持原请求顺序，拒绝无法确认路径的同名多值更新。保存、查询续期和失效标记写回检查 scope/store 强版本；草稿仍用其原始版本。失效登录保留私有时间戳和进程内最后有效额度，重开不访问上游，服务重启只保留失效标记。退出或外部凭据变化阻止迟到结果写回；接口返回新的脱敏 inventory 供后续操作使用。凭据不进入可携备份、队列或上传。详见 [千帆合同](qianfan-token-plan.md)。

北京时间 2026-11-22 续接收尾：Node 24.22.0 后端全量 5,199 通过、12 条件跳过、零失败；千帆后端在界面修正期间未变。最终前端全量 181 文件、1,339 项全部通过，相关 17 项也通过；typecheck、生产构建、copy/locale/UI-hardcode/guardrails 与 diff 检查通过。首轮前端有 6 项既有命令库/固定检查的 5 秒超时，两文件在 `--minWorkers=1 --maxWorkers=2` 下 12 项通过，随后同并发的两轮前端全量均通过；没有修改或放宽这些测试。日志 `/tmp/aitool-resume-20261122-node.log`、`/tmp/aitool-b1-fix-full-ui.log` 和 `/tmp/aitool-b1-fix-*.log`。

`scripts/acceptance/qianfan-plan-ui.mjs` 使用生产 Dashboard、真实本地鉴权 HTTP API 和隔离的官方响应 fixtures：最终 224 张截图、160 次鉴权请求、192 次隔离上游响应，零浏览器错误，覆盖简/繁、明/暗、1440/390 的八种组合及 28 个状态。源码 12 个、构建 537 个资产与最终截图指纹一致。复核发现末尾包的上下文丢失、Cookie 错误文案和浅色焦点对比三项；修正后完整矩阵重跑。原始完整独立复审覆盖 28 个八图板与 16 张原图；后续复评分因 50 图上下文上限改由新的独立上下文执行，只评分三项修正，全部 resolved/ship。最终浅/深焦点实测 5.254:1 / 7.068:1；文档比对完成，保留现有设计系统。证据在本地 `.impeccable/review/20261118/qianfan-plans/`，不提交截图。

没有真实百度账号、真实登录/计费/跨实际会话续期、物理设备或屏幕阅读器证据；这些继续待验收，fixtures 不替代真实额度正确性。D1、W1、X1 独立继续实施。

## D1：Linux 原生 AGY 会话删除与恢复

`agy-session-delete.js` 只开放 Linux native-cli/managed-cli UUID transcript。系统 flock 的继承描述符保持原生 presence 锁；同用户原生进程/打开文件检查补足官方 ACP 不持有旧 lease 的情况。确认包含 brain、独立 DB/伴随文件、annotations、summary DB/WAL/SHM、legacy index 和根范围，文件/SQLite 写入前重验。按 protobuf map key 与 SQLite conversation_id 删除，trajectory/root/fork-parent 都作为引用保留；较新 SQLite raw_summary、没有 legacy protobuf 的原生变体已支持。

先 flush 私有备份、目录和 manifest，再原子移入所选原生文件、更新 index、提交 SQL。多阶段失败恢复原数据；外部冲突保留 journal。恢复读取在分配前限制尺寸、拒绝重定向/特殊文件，并重新验证配置范围、目录和共享 DB 的 inode。事务完成后的清理失败不触发回滚；worker 超时先确认 worker 停止，再释放父进程的原生 lease。恢复 GET/POST 都要求本地鉴权且 no-store，GET 不返回正文或 SQL 行。界面在空历史列表仍可恢复，失败保留记录、显式重新载入强版本，重复点击只启动一次操作。共享 summary/index 变化使同根批量后续项的旧确认失效；逐项报告后重新预览，不自动替换用户确认的版本。详见 [原生删除合同](agy-session-delete.md)。

北京时间 2026-11-22 验证：Node 24.22.0 全量 **5,216 通过、12 条件跳过、0 失败/取消**；前端全量 **181 文件、1,346 项全部通过**。新增批量边界和最终 journal/worker 加固后的相关 **51 项通过**；会话页 **38 项通过**。typecheck、copy/locale/UI-hardcode/guardrails、生产构建与 diff 检查均通过。最初全量有一项既有 Command Code 等长重写测试落在同一文件系统 tick，显式更新时间后原有 69 项断言通过，独立提交 `3b227aa`；后续全量通过。日志 `/tmp/aitool-d1-full-node-final.log`、`/tmp/aitool-d1-full-ui-final.log`、`/tmp/aitool-d1-final-related.log`。

`agy-session-delete-native.cjs` 以绝对路径调用已校验官方 Linux **1.5.14**，使用明确的临时原生目录、合成 API key 和 loopback Gemini 响应，真实生成两会话的 DB/transcript。活跃客户端拒绝删除、关闭后删除一项、重新启动官方 ACP session/list 未复活该 ID，其他原生行字节保持不变。最终复跑 `/tmp/aitool-d1-official-final.log` 与本地 `official-native-report.json`。这是原生 ACP 的存储/重开证据，没有真实账号/账单或交互 CLI 首次条款接受。

生产 Dashboard 和真实鉴权 handlers 的最终隔离验收 **104 张有效截图、144 次本地请求、0 浏览器错误**，覆盖 13 状态与简/繁 × 明/暗 × 1440/390。测试注入真实提交后中断、外部替换和过期 manifest，确认空历史恢复、冲突字节不变和单次重试；初期 harness 的语言键/hover/禁用 FTS fixture 修正不计入通过证据，最终矩阵全部重跑。17 源文件、537 构建资产、104 PNG 完整解码和摘要匹配；主代理查看全部 13 八图板。机械 detector 只运行一次，结果 `[]`。新鲜独立复核依据 generated finish-reviewer fallback contract 完成五节审查，disposition 为 ship、material_fixes 无；独立文档比对完成，既有设计系统保持不变。证据保留本地 `.impeccable/review/20261118/agy-delete/`，不提交截图。

macOS/Windows 的真实删除锁/存储、物理设备和屏幕阅读器保持待验收，相关删除能力关闭。W1 与 X1 继续独立实施，D1 不向 T3 ACP 根传播删除能力。

## W1：保存 AGY 账号与受控原生切换

模块指南：[AGY 账号](agy-accounts.md)。Windows backend 对齐固定 cc-switch `09678477ec19947f1ea67966a49271a1dddd308c` 的正式 generic credential `gemini:antigravity`：裸 UTF-8 JSON、2,560 字节上限、超大 JWT 精简与实际编码后指纹核对。完整 JWT 留在私有保存副本。没有 Windows 实机证据，生产门禁维持关闭，管理 API 不能开启 verified 标记；named mutex 只证明 AiTool bridge 写入串行，不宣称原生 CLI 参与。

保存库/manager 跟随配置环境，私有 4 MiB/64 账号上限与 inode/时间/内容 CAS；默认原生登录共用跨环境事务锁。写前 durable journal、未知身份拒绝、结果不确定保留、重启核对与显式保留外部登录，关闭或环境切换取消在途登录/查询并阻止排队写入。helper 超时/越界与关闭等待进程 close，强制终止升级不提前释放事务锁。额度/保存副本删除只返回本地 inventory，不读写实时凭据；状态不触发 CLI/网络/登录/原生写入，原生读取失败仍显示保存账号与恢复记录。

稳定快照 Node 24 全量后端 5,231 通过、12 条件跳过、0 失败，前端 182 文件/1,353 通过。最后 helper 加固的 20 项 Windows/账号/API/进程回归与 30 项 Keychain/启动兼容均通过，包含本机强制终止后 PID 消失。类型、copy/locale（4,487 keys）、UI-hardcode、guardrails、生产构建和 diff 通过。日志：`/tmp/aitool-w1-final-full-{node,ui}.log`、`/tmp/aitool-w1-helper-final.log`、`/tmp/aitool-w1-native-compat.log`、`/tmp/aitool-w1-browser-review-fix2.log`。

生产 Dashboard、真实鉴权 handlers、私有 roots、注入 Windows 格式后端及 loopback Google 取得 27 状态/216 图、312 次本地 API 请求、40 次 Google fixture 请求、零运行时浏览器错误。八种组合为简/繁、明/暗、1440/390；含门禁、未知身份/保存、过期、外部变化、单次切换、pending recovery/焦点/冲突/保留确认、登录保存/取消、其他 scope、凭据上限、原生读取失败、64 行长列表与长账号移除确认。所有原图通过尺寸/PNG/hash 校验并生成 27 boards，当前源码与生产 bundle 指纹留本地证据目录。检测一次无 findings；首次完整独立复核要求移除确认显示所选账号，修正后同一复核者将该项评分为 resolved / ship，结论限于这项修正。长账号确认与真正 Tab 焦点证据随最终矩阵补齐。复核使用新独立 agent 和生成角色合同；文档比对记录在同一目录。

没有真实 Windows/macOS 设备、Google 账号/原生切换/额度、Windows ACL/CLI 并发锁/崩溃/PID 或屏幕阅读器证据；这些仍待验收。W1 实现与隔离行为证据不等于 Windows 平台验收，X1 的独立 ACP 目录在下一节单独验收。

## X1：官方 ACP 作为可选 API 上游

四个实现里程碑均已落实在 `src/lib/proxy/extensions/acp/`：独立私有账号/官方 RPC、真实核心文本 JSON/SSE、客户端 MCP 工具续接、默认关闭的 API/UI 与完整生命周期。模块使用 Easy v0.3.110 固定正式提交 `2a00436913c3d38e10f99b32b82f2f0f08767f2d` 的最终协议；保留 MIT license，核心与官方 CLI 都是外部二进制。使用入口、参数合同、启停/恢复与平台限制见 [ACP 指南](antigravity-acp.md)。

账号 store 不复制默认登录；Linux 官方 1.5.14 的 `UserConfigDir` 路径通过每账号 `XDG_CONFIG_HOME` 隔离，argv 明确独立 gemini-dir，剥离推理 endpoint/key 但沿用户网络 proxy。实测只给 gemini-dir 会读默认 credential-user-scope；修正后的 strace 路径记录在 `/tmp/aitool-x1-native-isolation2.log`。真实 OAuth/keyring 仍未验证，非 Linux 生产启动保持门禁。

工具等待保留原生 prompt、语义历史/工具身份和模型/账号代次；ordinary slot 释放、16 pending cap、十分钟 expiry。长函数名内部缩短后返回原名；工具 presentation `toolSummary` 不污染未声明的客户端参数。有效 sampling/token 限制明确未应用，不改变核心全局头策略。Responses 转换出的 assistant 工具消息可省略 content；等价 JSON 格式可续接，变更/重复/旧 ID 拒绝。关闭意图独立持久化并锁住启停，旧启动和 restored metadata 都不能覆盖 opt-out；损坏主状态仍可关闭。ETag write-ahead 保留结果不确定的提交，外部 group edit 阻止覆盖/删除，API 保持关闭。

IPC worker 拥有所启动的原生进程组。实际父进程 SIGKILL 和原生 leader 提前退出的测试确认 native/helper 均不再运行，SIGTERM 挂起会升级清理；不把 fixture PID 证据当作 Windows 验收。原生正常关闭等待落盘后 session close/EOF，默认 1.5 秒持久化窗口；进程 close 之后才提交 settled ownership。核心 pause/restart 与 serve close 均接入取消与清理。

私有 response receipts 从 raw RESP header 关联实际 execution/native UUID，normalize 后只保留有界安全身份，原始客户端 Key/上游 source/headers 不进入记录。未知精确 usage 只保留请求事实、不入桶。官方 output 已含 thoughts；签名原生 generation coverage 排除本次执行，pending 保持 cursor，unknown 不丢原生日志，后续独立 generation 继续可计。ACP native roots 在 transcript 页只读；保留原生性能指标与来源注解。

本包全量检查（末次 receipt 缺失保护之前）：Node 24.22.0 后端 **5,255 通过、12 条件跳过、0 失败/取消**（`/tmp/aitool-x1-full-node.log`）；前端 **183 文件、1,357 项通过**（`/tmp/aitool-x1-full-ui.log`）。21 项 ACP 合同测试涵盖 API 鉴权/no-store/上限、语义续接/长名/账号切换、opt-out/start 竞态/旧状态恢复、未知 usage、真实 PID、ETag 外改和结果不确定的写入。末次 receipt 缺失保护再通过 ACP/usage/session 相关后端 **54 项**（`/tmp/aitool-x1-related-final.log`）；登出取消标签修正再通过相关前端 **23 项**；类型、copy/locale（简繁各 4,534 keys）、hardcode、guardrails、production build/diff 均通过。动态 copy key 的 unused 提示和既有 bundle-size 提示不影响检查退出。

实际核心 8.0.76 二进制 SHA-256 `120fe02acee5e338b634057ea420088d17748b2461a23dd2ab77c7bc84ae17ea`。验收脚本 `scripts/acceptance/antigravity-acp-core.cjs` 完成 Chat/Responses JSON/SSE 文本和四种工具往返，使用真实子进程 fixture 时 12 records/8 execution IDs/8 known usage responses，已通过的原始输出为 `/tmp/aitool-x1-core-final-fixture3.log`。最终官方 Linux CLI 1.5.14 使用显式合成 Gemini Key、loopback Google，**12 请求/8 执行/28 fixture 请求/300 tokens**，8 个已 settled 原生日志连续两轮 sync 不重复；默认凭据/配置文件字节未变，HOME 未覆盖。最终输出 `/tmp/aitool-x1-core-final-official3.log`，隔离 root `/tmp/aitool-acp-core-DnH8Li`。原生 usage 与本地 prompt 估计不同，去重证明来自签名 UUID/generation 成员关系，不要求计数相等。中间参数/目录/持久化/捕获失败仅作为修正过程，不当作通过证据。

首次完整独立复核检查 176 原图/22 boards、28 source 与 537 build hashes，并查验 raw receipts 和八个签名 native markers，disposition 为 fix。三个 material findings 是折叠解释、新操作/确认的错误归属、独立文本检查的模型/时间/usage 出处；已在一次集中修正中补齐，并将启动前取消归一为 canceled。相关后端 55 项、前端 25 项通过，本地化增加三条检查结果文案（简繁各 4,537 keys）。修正后的同名矩阵加结果出处视图完成：23 状态/184 图、360 次鉴权 ACP 请求、64 个真实 stdio 子进程、零运行时浏览器错误；全部 PNG/CRC/完整解码/尺寸/hash 与当前 29 source、537 build 指纹通过，旧初审 boards/指纹保留在 before-review-fix。最终全量后端 **5,257 通过、12 条件跳过**（`/tmp/aitool-x1-final-full-node.log`），前端 **183 文件/1,359 项通过**（`/tmp/aitool-x1-final-full-ui.log`）；类型、copy/locale、hardcode、guardrails、最终构建通过。后续仅做三项修正评分和独立文档比对，不将修正评分称为新完整复核；评分上下文的替换和最终结论见下文。真实 Google OAuth/额度、macOS/Windows 原生目录/keyring/锁/PID、物理设备和屏幕阅读器仍待验收。普通 dev 提交，不推送、发布、部署或更改版本。

X1 最终修正评分为 **三项全部 resolved / disposition: ship**，结论仅覆盖初次完整复核的三个 material findings，不是新的整页完整复核。原复评分上下文长时间无输出、恢复后仍停滞，已换用新独立上下文按相同发现列表评分；新评分者只查看七个对应 boards 和八张原图（15 images），独立核对全部 184 PNG/23 boards、29 source/537 build 指纹。报告 `finish-verdict-recovery-20261122.md`，原完整复核保留为 `finish-review-20261122.md`。复核和文档比对均使用新独立 generic agent 与生成角色合同，未继承实施者上下文；此替代方式已披露。

独立文档比对核对 ACP guide、CLAUDE/PRODUCT/index/notices/plan/integration、最终日志与 source/build/capture hashes，并额外核验官方完整 CLI 归档 SHA-512、提取二进制字节、真实 core SHA-256、raw receipts/签名 markers/buckets；X1 文档与实现一致。索引旧日期和旧数量已改为以源码/模块指南为准，未改写旧 architecture 记录；DESIGN/sidecar 保持原字节，既有漂移仅记录。报告 `document-comparison-20261122.md`。普通本地 dev 提交包含代码、文本测试/验收脚本、许可证与文档；截图、私有验证数据和审查材料仍留本地，不推送、发布、部署或改版本。
