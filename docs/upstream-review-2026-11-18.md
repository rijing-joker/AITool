# 五上游增量评估 — 2026-11-18

**建议下一批先补 Kimi 子代理池引用保护、Qoder 自动模型归属、Gemini 原生模型发现和健康检查，再补新模型/速度档位定价并联调核心 8.0.76。** 新功能优先考虑 T3 Code 的 Antigravity 日志发现、更多 Skill 仓库来源、Kimi 思考/子代理池控件，以及按供应商比较同一模型的速度和工具调用表现。Antigravity ACP 接入值得做，但应作为独立功能。

本地对照提交为 `01c6866`（`fix: isolate configuration edits and retain session ancestry`）。该提交保存了原有未提交代码：配置目录切换隔离、按配置文件路径绑定客户端设置 revision，以及会话详情的祖先/子代理汇总修复。与 [11 月 14 日评估](upstream-review-2026-11-14.md)、[已融合记录](upstream-integration-2026-11-14.md)交叉核对；本轮评估没有修改运行时代码或已安装核心。

## 固定快照与覆盖

北京时间 **2026-11-18 00:45** 完成主线、正式 release 和标签 SHA 快照。比较起点是 11 月 14 日报告的五个主线 SHA。主线合计 **671 条**增量；Easy 正式版另有 **14 条**主线没有的提交，去重共 **685 条**。其中 Easy 的 **9 条**已在上次报告通过正式标签审阅，本轮新增审阅范围为 **676 条**。这些数字包含合并、发布、文档、测试与撤回，不等于功能数量。

| 项目 | 固定主线 SHA | 最新正式版 / 标签 SHA | 主线增量 |
| --- | --- | --- | --- |
| [TokenTracker](https://github.com/xiufengsun/TokenTracker) | `e2ff7493c600ec78ba1551490a053e5eedc4ae7a` | [v1.5.22](https://github.com/xiufengsun/TokenTracker/releases/tag/v1.5.22)，同主线 | 13 |
| [cc-switch](https://github.com/farion1231/cc-switch) | `09678477ec19947f1ea67966a49271a1dddd308c` | [v4.0.34](https://github.com/farion1231/cc-switch/releases/tag/v4.0.34) / `d243d970af87e13a243b005d6af73d0375050486` | 118 |
| [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI) | `8f847a4a6295e9b6b14c2522bfd4b035d100a0fd` | [v0.3.110](https://github.com/router-for-me/EasyCLIProxyAPI/releases/tag/v0.3.110) / `2a00436913c3d38e10f99b32b82f2f0f08767f2d` | 49，标签另补 14 |
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | `7df56074b252384d878ec4fca840552c6fb5236e` | [v8.0.76](https://github.com/router-for-me/CLIProxyAPI/releases/tag/v8.0.76)，同主线 | 59 |
| [Magpie](https://github.com/yetone/magpie) | `81c666e1c23ec2ca550bd404a0d7891a862569c6` | [v0.1.4393](https://github.com/yetone/magpie/releases/tag/v0.1.4393) / `b1f044fc1e19c36e82869f9966bc69793cb60859` | 432 |

Easy 的 ACP 工具往返、参数兼容、可靠关闭和健康检查预算改动需要看正式标签，默认分支还不包含它们。cc-switch 正式版之后的六条主要是重构；Magpie 正式版之后一条是服务端 advisor 调用独立计量。核心还单独核对了本地 pin [v8.0.69…v8.0.76](https://github.com/router-for-me/CLIProxyAPI/compare/v8.0.69...v8.0.76) 的 **60 条**完整增量。

## 优先修复与兼容性补齐

### 1. Kimi 子代理池引用保护

来源：Magpie [618bfc1a9587](https://github.com/yetone/magpie/commit/618bfc1a9587)。**高优先级，工作量中。**

Kimi Code 2.x 的 `[secondary_model.models]` 是子代理可用模型池；`default_model` 必须属于池，池里的 alias 必须存在，`default_effort` 也必须被池中模型支持。本地 [kimi.js](../src/lib/provider-switch/kimi.js) 的普通 provider 编辑/删除保护只检查主模型和 `secondary_model.default_model`。官方账号的 `updateOauthModels()` 已检查池成员，两条路径的保护范围不一致。

纯函数探针：主模型和子代理默认均为 `kept`，子代理池另外引用 `poolOnly`；删除 `poolOnly` 所属第三方 provider 成功，模型表只剩 `kept`，池仍留下 `poolOnly`。这证明可生成失效引用；本轮未启动原生 Kimi 验证其实际报错。

先把普通编辑/删除、断开、官方账号移除和恢复共用的引用检查补齐，并验证池/default/effort 一致性。已有引用优先拒绝删除并说明原因，不直接替用户改掉池策略。之后再添加下面的池编辑功能。

### 2. Qoder 的 `auto` 跟随当时的 runtime-config

来源：TokenTracker [bf256b72c919](https://github.com/xiufengsun/TokenTracker/commit/bf256b72c919)。**高优先级，工作量中。**

本地 [rollout.js](../src/lib/rollout.js) 的 Qoder 新格式解析忽略 `runtime-config`。隔离输入：08:00 同一 session 显式选 `dfmodel`，08:01 assistant 仍记 `model: auto`，input 10/output 2。本地入队为 **auto / 12 tokens**；第二轮解析不重复入队。总量消重正常，但模型归属缺失。

可按上游收集每个 session 的配置时间线，只有占位 `auto` 才继承使用记录之前最近一次配置。显式 assistant 模型保留；之后改模型不改写前面的回合，真正切回 Auto 仍保留 auto，缺时间戳不猜。沿用本地贡献账本，把历史 auto 桶的贡献迁到真实模型桶，同时保持 CN/国际、项目队列和两轮 sync 的总量不变。Analytics 会话侧也应采用相同归属规则。

### 3. Gemini 原生模型列表

来源：cc-switch [eb8c190ac2d7](https://github.com/farion1231/cc-switch/commit/eb8c190ac2d7)、[373c223f89d0](https://github.com/farion1231/cc-switch/commit/373c223f89d0)。**高优先级，工作量小到中。**

本地 [api.js](../src/lib/provider-switch/api.js) 的 `fetchModelList()` 不按协议分流，编辑器也未传 `meta.apiFormat`。记录请求的合成 fetch 探针确认：Gemini 官方地址被请求为 **`/v1/models` + `Authorization: Bearer`**。能解析 `{models:[{name}]}` 并不能修正请求协议。

Gemini CLI 及 Claude 表单里的 Gemini Native 应使用 **`/v1beta/models` + `x-goog-api-key`**。兼容 `/v1`、`/v1beta` 基地址，保留显式 modelsUrl 和已有 header/envref 的身份约束；模型列表有界分页或请求足够大的 pageSize。Google 的 `400 API_KEY_INVALID` 应显示为凭据错误。还要让协议变化使旧的列表和在途结果失效。本轮没有请求 Google 或使用真实 API Key。

### 4. 健康检查支持新版 Interactions，并说明生成预算耗尽

来源：Easy [19e19e64cd4d](https://github.com/router-for-me/EasyCLIProxyAPI/commit/19e19e64cd4d)、[0d73fcc29dab](https://github.com/router-for-me/EasyCLIProxyAPI/commit/0d73fcc29dab)。**高优先级，工作量小到中。**

本地 [provider-health.js](../src/lib/proxy/provider-health.js) 只认 `content.delta` 和旧 `interaction.complete`。合成 SSE 探针中，旧事件正常，新 **`step.delta`** 和 **`interaction.completed` / status `succeeded`** 都报“未收到首 Token”。这是协议误报。

另一个 Gemini 样例只有 `MAX_TOKENS` 和 16 个 thinking tokens，本地仅返回 `responseLatencyMs`，没有明确的预算耗尽标记。应同时更新事件识别、完成状态、探测请求预算和结果文案，区分首文本、只生成思考耗尽预算、超时与真正无输出。不能给没有首文本的记录虚构 TTFT，也不能把所有空完成都当成功。

### 5. 新模型、原生角色别名和请求速度档位的成本

来源：TokenTracker [c58cf512af5e](https://github.com/xiufengsun/TokenTracker/commit/c58cf512af5e)，cc-switch [6daff81b6c22](https://github.com/farion1231/cc-switch/commit/6daff81b6c22)、[f37b4ba27513](https://github.com/farion1231/cc-switch/commit/f37b4ba27513)，Magpie [a75a1fffcbf3](https://github.com/yetone/magpie/commit/a75a1fffcbf3)、[58f24cc23527](https://github.com/yetone/magpie/commit/58f24cc23527)、[6c31af7ad9af](https://github.com/yetone/magpie/commit/6c31af7ad9af)。**中高优先级，工作量中。**

隔离调用本地定价器，`gemini-4-hydrogen`、`muse-wonder-1.0-max`、`qwen4-max`、`gemini-pro-orchestrator-g1-pro`、`gemini-flash-worker-agy` 都是 **unpriced**。可补 Hydrogen、Muse Wonder、Qwen4 Max 的已核实价格和明确 effort 别名；AGY 的规划/执行角色映射分别落到 Carbon/Argon/Hydrogen。原生数据库已有 field-19 读取，但还缺上游按 field-21 具体模型优先、field-19 角色回退的细化，不应把整个 Orchestrator 都记成一个模型。Gemini `-trial` 仅在证据支持的 Gemini 变体上回退，其他供应商的 trial SKU 保留独立价格。

本地 **Tokens 汇总已读 `upstreamServiceTier`，保留 priority/ultrafast 子集**；缺口在 **Proxy 请求成本和手动余额估算**：[pricing.js](../src/lib/proxy/pricing.js) 的估价只接 token 与 executor，API 调用没有传入已观察档位。合成价格 input 10/output 50、各 1,000 tokens，default/priority/ultrafast 均得 **$0.06**。这证明估价忽略档位，不代表所有供应商都采用同一个倍率。应按模型/供应商可信的实际档位价格估算，明确未知价格；不要仅凭请求里想要 Fast 就加价。

Analytics 的 curated 价格需保持五份 edge 源码一致；Proxy/CLI Sessions 的 models.dev 定价独立处理。Carbon/Argon 已有 11 月 30 日结束的介绍价及之后价格，不照搬上游静态价格覆盖日期边界。Cyber Permissive 和 `grok-bot-default` 的本地探针已保持 unpriced，不把它们列成现有误价。新价格还需要独立核实官方页面，本轮只核对固定上游源码及本地算法。

### 6. Claude 正在运行的会话撤销旧环境变量

来源：cc-switch [9bc6824323ee](https://github.com/farion1231/cc-switch/commit/9bc6824323ee)。**中高优先级，工作量中，需原生兼容验证。**

上游针对 Claude Code 2.1.318 的增量 `Object.assign(process.env, env)` 行为：从文件直接删除变量，开着的会话仍可能持有旧 endpoint/key/model。它先把已核实可安全撤销的字段短暂写为空串，再有条件清理空串。

本地 [targets.js](../src/lib/provider-switch/targets.js) 直接删除旧 provider 仍拥有的字段。纯投影加模拟 `Object.assign` 探针显示，settings 变为 `{}` 后模拟进程仍持有旧地址和 token；这是对上游所述读取行为的模拟，**没有执行原生 Claude**。

可移植限定字段的两阶段撤销，但延迟清理必须绑定配置目录、文件 revision 和最近切换代次，用户新写入/新切换不能被旧清理覆盖。空串不长期留在子进程环境；启动时决定的功能仍需重启提示。应使用当前实际 Claude 版本验证后再纳入切换合同。

### 7. 外部核心 8.0.69 → 8.0.76

**高优先级，联调工作量中到大。** 本地 `core-version.txt` 和两个可选插件 SDK 仍是 **8.0.69**。主要收益：

| 更新 | 对 AiTool 的价值 |
| --- | --- |
| [零输出/只有 signature 的失败提前处理](https://github.com/router-for-me/CLIProxyAPI/commit/f2efe2c41305)、[Gemini 429 Retry-After](https://github.com/router-for-me/CLIProxyAPI/commit/ed1c23f9acac) | 减少先回 HTTP 200 再发现无输出；按服务器真实重试时间冷却。 |
| [原生 Gemini thinkingLevel](https://github.com/router-for-me/CLIProxyAPI/commit/3d1a0e0d1072)、[Gemini 图片 → Responses](https://github.com/router-for-me/CLIProxyAPI/commit/0f8c40e1fe7f)、[Claude JSON Schema](https://github.com/router-for-me/CLIProxyAPI/commit/43806c865da7) | 修正思考参数、图片输出及结构化结果的协议转译。 |
| [Responses WS 提交前失败转移](https://github.com/router-for-me/CLIProxyAPI/commit/a8c9c8a4a4d7)、[提交后 replay guard](https://github.com/router-for-me/CLIProxyAPI/commit/14144df573c7)、[嵌套 overload 重试头](https://github.com/router-for-me/CLIProxyAPI/commit/deacbf2199b1) | 改善 Codex 长会话及过载恢复，同时保留已提交结果的重放边界。 |
| [字符串/无 type 错误保留](https://github.com/router-for-me/CLIProxyAPI/commit/20df0c25b214)、[策略拒绝按请求故障分类](https://github.com/router-for-me/CLIProxyAPI/commit/1f76e479c421) | 避免丢失失败原因或把请求错误误判为账号故障。 |
| [plugin 凭据身份保留](https://github.com/router-for-me/CLIProxyAPI/commit/95ebe39c1dbc)、[Claude 过期 refresh 终止](https://github.com/router-for-me/CLIProxyAPI/commit/0bfb3d01cbff)、[过期检查退避](https://github.com/router-for-me/CLIProxyAPI/commit/7df56074b252) | 减少凭据错配和无效刷新循环。 |
| [有界 Codex scheduler continuity hook](https://github.com/router-for-me/CLIProxyAPI/commit/7fcdfcfe175d) | 新增 `scheduler.continuity` 接口，需要一起核对两个插件的 SDK/实际加载和重试行为。 |

最新默认值已 [关闭池级 TOS 暂停](https://github.com/router-for-me/CLIProxyAPI/commit/e96d4c481885)，升级时不能照搬中途版本的默认值。新增 payload 文本替换是可选正文处理功能，不随升级默认开启。

先用隔离 8.0.76 二进制验证四协议 JSON/SSE、工具、thinking/图片/Schema、WS 错误与重放、取消/截断、ETag、usage 唯一计数及桶连续性；重跑现有停机 drain 和两插件实际 ABI。通过后更新新安装 pin。改变 pin 不自动替换用户已安装二进制；此次没有安装或运行新版核心。

## 值得新增的功能

| 候选 | 本地差距与接入建议 | 优先级 / 工作量 |
| --- | --- | --- |
| **T3 Code Antigravity profile 自动发现** — TokenTracker [6f181912272b](https://github.com/xiufengsun/TokenTracker/commit/6f181912272b) | 新目录是 `~/.t3/userdata/providers/antigravity/<profile>/antigravity-acp/brain`。临时目录实际存在 transcript，本地发现结果仍是 `files: []`。把有限目录发现接到 sync/status/analytics/CLI Sessions，支持 `TOKENTRACKER_T3_HOME`；物理路径去重并保留已有 cursor，不可因 WSL/磁盘暂时不可读撤回历史。 | 用 T3 时高 / 中 |
| **Skill 仓库支持 GitLab、Gitea、Forgejo** — cc-switch [dbc7eb713b22](https://github.com/farion1231/cc-switch/commit/dbc7eb713b22)、[8cb33413b3b1](https://github.com/farion1231/cc-switch/commit/8cb33413b3b1) | 本地 `skills-manager.js` 下载/tree/readme/update 都固定 GitHub。可抽象公开仓库 adapter，支持自建 HTTPS、端口、多级 namespace、branch/path 和固定 revision。身份需带 host，避免上游“同 owner/name 换站点替换”的碰撞；安装、批量更新、来源验证、恢复共用身份。角色导入可后续复用。 | 中高 / 中到大 |
| **Kimi 思考等级与子代理池控件** — Magpie [ec8125e680db](https://github.com/yetone/magpie/commit/ec8125e680db)、[618bfc1a9587](https://github.com/yetone/magpie/commit/618bfc1a9587) | 现有模型 capability 元数据和原生 TOML 编辑不等于完整控件。支持 `[thinking]` 的 enabled/effort，以及 secondary_model 的默认、pool、每项用途、默认 effort；按池能力交集限制选项，官方 OAuth 模型 alias 继续受现有管理边界保护。 | 中高 / 中 |
| **同模型按上游的速度排行与固定任务检查** — Magpie [2ace1610207a](https://github.com/yetone/magpie/commit/2ace1610207a)、[5bfa57e3d37b](https://github.com/yetone/magpie/commit/5bfa57e3d37b) | 现有请求 TPS/TTFT 和单次健康探测可复用。增加 provider + model 的样本数、中位 TTFT/解码速度及失败情况；短输出、取消和失败不进入速度样本。显式检查做固定答案和工具调用，展示返回模型/正确次数/耗时，不据一次题目推断模型真假；真实探测费用照常计一次。 | 中高 / 中 |
| **统一 slash command 库与原生命令导入** — Magpie [91d27452b70e](https://github.com/yetone/magpie/commit/91d27452b70e)、[ec1a1a7a55e3](https://github.com/yetone/magpie/commit/ec1a1a7a55e3) | 本地已有 prompts、roles、Skill 和项目分发，缺独立命令库。按 Claude commands、Pi prompts 等原生格式明确适配，导入保留来源，分发前预览；占位参数、frontmatter 不通用照搬。 | 中 / 中 |
| **Ollama Cloud 套餐额度** — cc-switch [1d68de345884](https://github.com/farion1231/cc-switch/commit/1d68de345884) | 官方 `https://ollama.com/api/balance`，可以接已有额度体系。只识别云端主机；本地 Ollama 不标套餐。按窗口解析 included/remaining、无套餐、无效 Key、暂停状态。 | 常用时中高 / 小到中 |
| **Qwen AI 平台与百度千帆个人 Token Plan** — Magpie [11ddf076b46a](https://github.com/yetone/magpie/commit/11ddf076b46a)、[8f3f7a46af2f](https://github.com/yetone/magpie/commit/8f3f7a46af2f)、[4a1ac8442114](https://github.com/yetone/magpie/commit/4a1ac8442114) | 通过显式控制台登录状态查询，千帆还区分月额度、赠送与购买包。与此前 Alibaba AK 管理接口方案不同；不自动读取浏览器 cookie，也不把推理 Key 当控制台凭据。需要真实只读额度核验和失效处理。 | 按使用情况中 / 中到大 |
| **Antigravity CLI 会话删除** — cc-switch [5ed281955182](https://github.com/farion1231/cc-switch/commit/5ed281955182) | 本地 AGY 删除明确禁用。上游同时处理 transcript/目录、会话索引、摘要库和 presence lock，拒绝正在打开的会话与 IDE/纯索引记录。应新增专用 native deletion adapter，保留现有新鲜 revision 确认；不可只取消 blocked 标记。 | 按需中 / 中到大 |
| **Windows AGY 官方账号切换** — cc-switch [a6f0101b9b25](https://github.com/farion1231/cc-switch/commit/a6f0101b9b25) | 本地 official account manager 默认只支持 macOS。需要 Windows 原生凭据/刷新适配和真机验证；独立于现有跨平台 provider launch 配置。 | Windows 用户中高 / 大 |
| **AGY 原生 TTFT/调用时长** — Magpie [1549ccf7436f](https://github.com/yetone/magpie/commit/1549ccf7436f) | 补原生 step 起始/首内容/完成时间及同一 response 跨 step 归并。已有 session active_ms 不能直接当模型生成耗时；缺元数据不估算 TTFT。 | 中 / 中 |
| **MCP 命令中的 `%USERPROFILE%`** — Magpie [7b002b6be8d0](https://github.com/yetone/magpie/commit/7b002b6be8d0) | 本地 `$USERPROFILE` 和 `~/` 已能解析；探针只有百分号形式仍原样保留。可补命令/参数的可移植 home 展开，检查、Hub 和投影共用解析；不是改所有 envref 语法。 | 多机使用时中 / 小 |

### Antigravity ACP API 接入：值得独立做

Easy [83d8ca8d5a0e](https://github.com/router-for-me/EasyCLIProxyAPI/commit/83d8ca8d5a0e) 及正式版后续 [809343d05774](https://github.com/router-for-me/EasyCLIProxyAPI/commit/809343d05774)、[8876f7eff476](https://github.com/router-for-me/EasyCLIProxyAPI/commit/8876f7eff476) 把官方 agy CLI 作为 ACP 子进程接到代理，提供多账号独立 runtime home、模型列表、文本/SSE、工具往返和显式启停。本地 `agy.js` 目前管理原生配置和启动，不提供这个推理 adapter。

可沿用本地可选 extension + loopback adapter + 受管 v8 group 的架构：由官方 CLI 管理登录，账号不互换凭据文件；启动必须显式开启，停用先保存关闭意图、取消等待工具与子进程，再清理所拥有的 group。正式源码已修正“登录/刷新/重启又自动开启”的问题，应从最终合同实现。

它的兼容边界也要保留：[固定源码说明](https://github.com/router-for-me/EasyCLIProxyAPI/blob/2a00436913c3d38e10f99b32b82f2f0f08767f2d/docs/acp-access.md) 中，已完成历史按文本送入新会话，工具结果才延续等待中的同一次执行；system/developer 单独追加并保留官方指令。图片、strict/named/required tools、结构化输出、Responses compact、完整 Codex 传输尚不支持；部分采样/Token 上限参数仅接收并报告未应用，不能声称已经执行。上游真机证据仅 Windows agy 1.4.12；本轮没有在 AiTool 运行 ACP。

因此这是 **大工作量、场景明确时高收益** 的独立接入，排在正确性和核心联调之后。

## 已有能力、暂缓与不直接照搬

- **Skill 更新先暂存再替换**：本地 `installSkill()` 已下载到独立临时目录，保存旧副本，rename 替换与恢复，并在提交点重读目标意图。cc-switch 的 staged-copy 修复不算本地新增；不要移植成先删目标再复制。
- **Command Code `/providers` 误判**：探针已拒绝 `/providers`、`/provider-v2`，保留 `/provider`、`/provider/v1`。本地 URL 主机/路径段检查还避免了路径包含别家域名的误判。
- **Easy YAML 多词 key 丢失**：缺陷在它的 `yaml-serde-edit` 库；本地使用 Node YAML 和 ETag native group 保存，没有对应库。可借用样例补 alias 往返验证，无需更换解析架构。
- **Codex CLI 路径发现**：Easy 先发布、随后撤回的“扫描 App 内置 CLI / 按最高版本”不是最终策略。最终 [dcb99d51ec70](https://github.com/router-for-me/EasyCLIProxyAPI/commit/dcb99d51ec70) 尊重显式 override、PATH 顺序，CLI/App 分开并复用一次版本探针。本地使用 `command-runner.js` 的公共解析器；若补此项，应专项测试显式无效路径、shim 与实际 launch，不能根据撤回提交接管 App 私有 CLI。
- **Codex context window**：本地官方目录模板、显式窗口与 profile/global 优先级已实现，不把 Magpie 的 272K/500K 常量直接覆盖本地原生目录和用户值。按实际安装客户端 schema 做兼容验证比写死新列表更有用。
- **会话正文搜索与项目指令**：已有本地默认关闭的 bounded FTS 和项目分发。Magpie 新的 session-search MCP 可作为以后显式给 Agent 读取历史的扩展；其返回正文不能进入 analytics/cloud upload。项目指令不能整项重复算新增。
- **OpenClaw 表单模型登记、Hermes 删除/目录迁移**：上游主要涉及特定表单和 React/Rust状态路径。本地 native additive 与配置环境已有独立实现，本轮未发现同样的可复现缺陷，不能仅凭标题宣称需要同样补丁。
- **OpenCode free transport**：Magpie [be6f8b730efa](https://github.com/yetone/magpie/commit/be6f8b730efa) 报告 Bun 与 Go/curl 得到不同供应商结果。本地是独立 Node adapter；尚无本地真实证据证明它也失败。需要单独验证供应商支持的调用方式与当前模型可用性，不据其测试结论默认替换运行时。
- WorkBuddy 原生账号/models.json、每 Key 价格倍率、Alibaba AK 额度、MCP 多账号和本机命令覆盖仍是此前未做的专项。新的 WorkBuddy effort UI 可并入其原生管理项目。
- 云配置同步、Realtime/TTS、完整 Claude Desktop 接管、正文替换/PII/记忆、插件市场和发布机制均是独立系统。个人 fork 继续普通 `dev` 提交，不 bump 应用版本、不发布、不部署上游云服务。

## 建议实施顺序与验证记录

1. **正确性小批次**：Kimi 池引用 → Qoder runtime 模型 → Gemini 原生列表 → Interactions 健康检查。分别验证原生引用一致性、两轮 sync、协议/header/分页和新旧 SSE。
2. **成本与兼容性**：补模型/AGY角色价格及 Proxy 实际速度档位；Claude 热切换先用真实客户端验证。保留现有价格日期和账本边界。
3. **核心联调**：8.0.76 四协议/WS/usage/drain + 两插件 ABI，之后更新新安装 pin。
4. **短功能**：T3 发现 → 多来源 Skill → Kimi 控件 → 上游速度与固定任务对比；命令库/额度按使用场景继续。
5. **专项**：ACP 接入、AGY Windows、原生删除、WorkBuddy/MCP账号与云配置。

本轮提交前 Node **24.22.0** 全量测试 **4,956 通过、12 条件跳过、0 失败/取消**；ProviderSwitchPage **14 项**通过，TypeScript、生产构建、copy/locale/UI hardcode/architecture 校验通过。保留现有 unused-copy-key、browser crypto externalization 和 bundle-size 提示。日志为 `/tmp/aitool-precommit-20261118-{node,dashboard,typecheck,build}.log`。这些验证覆盖本次保存的原有代码，不证明以上候选已经实现。

研究证据目录：`/tmp/aitool-upstream-review-20261118-ygfs0fqo/`。保存完整分页提交列表、compare、release、**75 份提交详情**和 **22 份固定 SHA 源码**；`manifest.json`/`source-manifest.json` 保存 SHA 与源码信息，`probes.cjs`/`probe-results.json` 保存合成输入和观察。探针使用临时目录、纯投影及合成 JSON/SSE，无真实账号或供应商请求。

Magpie aggregate 文件表达到 GitHub 300 文件上限，重点提交和固定源码补充了候选核对；此报告不代表五个项目所有文件的逐行审计。没有运行上游完整测试、8.0.76、原生 Kimi/Claude/AGY、真实计费/额度、Windows/macOS/WSL 或浏览器验收。模拟结果与上游测试描述都不冒充本地原生验证。
