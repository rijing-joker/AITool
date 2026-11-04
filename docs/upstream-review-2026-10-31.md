# 五上游更新评估 — 2026-10-31

对照当前 checkout `66e050c`、[10-29 评估](upstream-review-2026-10-29.md)与[10-29 实施](upstream-integration-2026-10-29.md)。10-29 的大部分候选已有源码落地，不能再当作待引入功能。本轮只评估、记录候选并执行临时合成检查；未实施业务改动。

**推荐先升级核心并修统计/额度兼容，再完善 MCP Hub 的直连例外和 DSH 的双配置管理。** 最明确的增量是核心 v8.0.48、Codex 会话/账本一致性、Qoder 百分比与缓存、ZCode 新额度格式、Kimi 月度响应兼容。WorkBuddy 分版展示、15 个模型的固定定价和账号切换健壮性可同轮选择性引入。

## 固定快照

2026-10-31 17:20–17:21（北京时间）在线读取 GitHub 后固定以下主线 SHA。正式版通过 tag 另行解析；主线候选不一定已发布。提交数相对 10-29 的融合快照，包含发布、合并、文档和样式提交，不代表功能数。

| 上游 | 10-29 融合快照 | 本次主线快照 | 最新正式版 | 新提交 |
| --- | --- | --- | --- | --- |
| [TokenTracker](https://github.com/xiufengsun/TokenTracker) | `f80ed15a0976f076a3f41ccdd9a202ac7d09d409` | `a9ef316fbe58cf594dbefa7cdbfd5f71cfa212f1` | v1.5.2，tag 等于本次主线 | 15 |
| [cc-switch](https://github.com/farion1231/cc-switch) | `9403960f82efeef884460f4317ade14adaed9bb0` | `e49d12a5f90b70107cc4e69b6621d2e218524890` | v4.0.22，tag `b76426741ef93069e2f374ac01ca7ef5760e1d0e`；主线已有发布后修复 | 48 |
| [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI) | `066ed455ffb711ca34bfcd067bdf633d505f5768` | `64677d4b0fd275cf3c397c0d4b965a91dfc99cf7` | v0.3.60，tag 等于本次主线 | 23 |
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | `90c447d3a8727d115aa7552ec93ce023736ed492` | `dbb706215a3afd2f0ea3c96482d4233856466caa` | v8.0.48，tag 等于本次主线 | 27 |
| [Magpie](https://github.com/yetone/magpie) | `5143bf593aef900cc392b0255e8c722f838014a5` | `1e15a7a3b971a3938e0b8c4f57c12fb97bfd9f0d` | v0.1.2360，tag `6893cfbe34f30ad9b792d29dc4948b3afd509bcc` | 427 |
| Magpie [社区插件](https://github.com/magpie-community/plugins) | `6a86762e26d3ff8e42d928c913a78f9c16da711e` | `622f950392a020de8800efa87fee4bb88a0e21f7` | 各插件独立版本；WorkBuddy 已到 0.2.6 | 71 |

## 优先引入的修复

### 1. CLIProxyAPI v8.0.47 → v8.0.48：稳定性与结构化用量（高优先级，中等）

本地 `core-version.txt` 是 v8.0.47。新发布可直接获得：

- [`4cb98e3c`](https://github.com/router-for-me/CLIProxyAPI/commit/4cb98e3ccdc3)：修复 Responses WebSocket 延迟日志保留请求对象的内存问题。
- [`f013eb66`](https://github.com/router-for-me/CLIProxyAPI/commit/f013eb662aa2)：缺 `[DONE]` 的不完整 OpenAI 流不应让凭据进入冷却，减少误切账号。
- [`7df437c8`](https://github.com/router-for-me/CLIProxyAPI/commit/7df437c8229e)：AI Studio relay 的分片 SSE 重组。
- [`12d97cfe`](https://github.com/router-for-me/CLIProxyAPI/commit/12d97cfe196b)、[`81de4b9c`](https://github.com/router-for-me/CLIProxyAPI/commit/81de4b9c48e8)、[`068fe153`](https://github.com/router-for-me/CLIProxyAPI/commit/068fe153efa6)：Claude 动态工具添加，以及 Gemini/Antigravity 工具结果错误语义。
- [`514d09f7`](https://github.com/router-for-me/CLIProxyAPI/commit/514d09f746ff)：Codex 凭据无法自动续期时提供恢复诊断。
- [PR #7074](https://github.com/router-for-me/CLIProxyAPI/pull/7074)：Anthropic、OpenAI/Codex、Gemini 与 xAI 的结构化用量，包含缓存 TTL、服务端工具计数、分轮用量、图像/音频属性及上游费用信息。

建议拆成“外部核心升级验收”和“明细展示/计价接入”两个步骤。核心继续保持外部进程，复用 `scripts/acceptance/proxy-core-smoke.cjs` 核对 ETag、RESP、流式/取消与重启账本连续性，不能以改 pin 代替兼容验收或本机安装更新。

本地 `usage-record.js` 的 spread 已能保留新增的顶层 `cache_details` / `tool_usage_details`，但 `tokens` 被重建后不会保留新的 TTL token 字段；Requests 类型与页面也没有对应明细。合成记录确认 `tokens.cache_creation_1h_tokens:100` 归一化后消失，顶层 `cache_details.ephemeral_1h_input_tokens:100` 仍在。建议显式归一化数值字段、保留缺失与零的区别，并接到现有 1h cache-write 定价路径。分轮和工具计数是明细，不能再加到已经包含它们的总 token；上游费用与本地估价分别表达。

落点：`core-version.txt`、`src/lib/proxy/usage-record.js`、`usage-bridge.js`、`pricing.js`、`dashboard/src/lib/proxy-api.ts` 与 Requests 明细。只保留计数/属性，不增加提示词或请求正文记录。

### 2. Codex 会话与账本的一致性（高优先级，中等）

来源：TokenTracker [`0258ac0b22`](https://github.com/xiufengsun/TokenTracker/commit/0258ac0b22)。

本地 `scanCodexSession()` 与队列解析使用不同的 total/dedup 策略。Node 24 临时 fixture 复现：先写仅 `total_tokens:42` 的旧格式事件，再在同一时间戳写模型明确的 60-token 事件，**队列保留 42，Sessions 却显示 model-a 的 60**。这是同日志不同统计面的实质偏差。

建议引入共享的账本语义或明确的 ledger 模式，覆盖 total-only 旧日志、同时间戳重复事件、模型归属、重置和压缩/分页日志，并只使 Codex 的缓存失效。

**不要整体照搬上游 fork 的 500ms 启发式。** AiTool 已有更完整的 `codex-fork-replay.js` 原生父链校验、分页合并和未解析父链延迟提交；保留这些能力，在同一回归集里验证会话、队列和模型分组一致。定价仍按分列 token，不从孤立 total 猜费用。

### 3. Qoder 额度百分比与新旧来源选择（高优先级，小至中等）

来源：TokenTracker [`fff445d731`](https://github.com/xiufengsun/TokenTracker/commit/fff445d731)。

本地 `normalizeQoderRpcUsage()` 仍信任可能是 fraction 的 `totalUsagePercentage`。临时纯函数检查：`used:25 / total:100`，返回 `totalUsagePercentage:0.25` 时，界面得到 **0.25%，应为 25%**。

本地也在扫描 `main.log` 前直接返回磁盘缓存，所以客户端刚刷新的 add-on/订阅数据可能输给旧快照。建议百分比按窗口自身 used/total 计算；日志与缓存按摘要行时间比较，不能拿文件 mtime 冒充新额度；隐藏无实际额度的空窗口。保留 CN CLI、桌面订阅和 add-on 各自语义。

落点：`src/lib/qoder-limits.js`、`usage-limits.js`、额度卡规格及必要的原生显示面。

### 4. ZCode 新窗口、旧版账号与缓存恢复（高优先级，中等）

来源：TokenTracker [`ad1107c4c3`](https://github.com/xiufengsun/TokenTracker/commit/ad1107c4c3)、[`125f1c1ea0`](https://github.com/xiufengsun/TokenTracker/commit/125f1c1ea0)、[`45f8261941`](https://github.com/xiufengsun/TokenTracker/commit/45f8261941)。

本地 `zcode-limits.js` 未接 `CREDIT_LIMIT`、`other_region` 和 last-good 磁盘缓存。建议整组引入：

- 新版 5h/周额度兼容 `TOKENS_LIMIT` 与 `CREDIT_LIMIT`。
- 旧版仅有 config key 的布局恢复登录附属额度；有多账号记录时仍必须证明所属账号。
- 从原生日志只读显示另一地区的套餐；reset-card/start-plan 等个人附属额度不跨地区拼接。
- 网络暂时失败时显示当前账号、地区、套餐/团队范围的上次有效快照，并标出时间；过期窗口不复用，401/403 保持重新登录提示。

只修改额度模块，不触碰 AiTool 已有的 ZCode 历史 token 修复与共享队列保护。

### 5. Kimi 月度额度的完整响应兼容（高优先级，小）

来源：Magpie [`cf3a2cc838`](https://github.com/yetone/magpie/commit/cf3a2cc838)。

10-29 已引入 Month，但本地 `kimi-usage.js` 只认 snake_case 的 `limit_month_total.used_ratio` 与文本 reset。临时检查确认：

- 只有 `limit_month_code` 时返回空列表。
- `limitMonthTotal.usedRatio` 时返回空列表。
- 数字 epoch reset 时能读百分比，但重置时间丢失。

建议兼容 camelCase/snake_case、秒/毫秒重置时间，以及旧 `limits[]` 的周/月周期；**total 月窗口优先，只有 total 缺失时才把 code 当月窗口，不能把两者加总。** 官方账号、Coding Plan 和 Limits 继续共用一个归一化函数。

EasyCLIProxyAPI [`f6380ff1b2`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/f6380ff1b2) 的 Kimi 域名修复是另一个入口：AiTool provider-switch 已按 region 固定官方主机，代理凭据配额则走核心插件 API；应核对插件返回，不要把上游浏览器直读凭据/请求实现原样搬进来。

### 6. OpenCode V2 provider 字段贯通（较高优先级，中等）

来源：cc-switch [`ed494fbc7c`](https://github.com/farion1231/cc-switch/commit/ed494fbc7c)。

10-29 已兼容 OpenCode V2 的 MCP 布局，但 provider 编辑与 diagnostics 仍读 `options.baseURL`，没有 `settings.baseURL`；本地编辑器路径也固定旧字段。建议按原配置格式处理 `npm/options` 与 `package/settings`，使导入、模型发现、可达性检查和保存读取同一真实地址，保留原生格式和外部编辑。不能把“MCP V2 已支持”当成“provider V2 已全支持”。

## 值得扩展的功能

| 候选 | 当前差距与收益 | 工作量 / 建议 |
| --- | --- | --- |
| **MCP Hub 的逐服务器直连例外** | Magpie [`b889ffe813`](https://github.com/yetone/magpie/commit/b889ffe813) 与 [`0d5df496aa`](https://github.com/yetone/magpie/commit/0d5df496aa)：部分 server 保留客户端原生配置，其他继续聚合。本地 Hub 按 app 收集所有启用 server，进程池按 server 共享；项目相关工具不能自然获得每个客户端线程的 cwd | **推荐，中等。** 在 SSOT 增加 shared/direct 策略；投影保留直连项，Hub 列举、调用与进程清理都排除它。Codex 直连保留原生 command，让客户端在实际线程目录启动。复用文件级备份与恢复收据 |
| **DSH Web/Desktop 联动和官方登录** | cc-switch [`6fa328f3bd`](https://github.com/farion1231/cc-switch/commit/6fa328f3bd) 及后续修复：Web/Desktop 同步 provider/MCP，已有 headless/acp 也覆盖，官方账号余额/赠金与卡片联动。本地固定 `profiles/web/cordis.patch.yml`，尚无 DSH 官方账号管理 | **推荐，中至大。** 先完成双配置预检/备份/回滚，再接官方登录。只创建 Web/Desktop，其他 profile 已存在时才处理；冲突不覆盖，凭据仍用原生 v1 存储。已有 DSH 会话/统计无需重做 |
| **WorkBuddy 国内与 AI 两张额度卡** | TokenTracker [`2ea4010899`](https://github.com/xiufengsun/TokenTracker/commit/2ea4010899)。本地已分别查询两版，但 `selectWorkbuddyLimits()` 最后合成一行，双登录时看不到另一版额度 | **推荐，小至中等。** API、显示偏好、额度页和原生面分别暴露两版，旧偏好迁移兼容；独立池不相加 |
| **15 个模型固定定价** | TokenTracker [`03bfd5b222`](https://github.com/xiufengsun/TokenTracker/commit/03bfd5b222) 将实际使用的 LiteLLM-only 模型补入 curated/edge；本地 `exact` 尚缺这 15 项，包括 GPT-5.5、GPT-5.4 Pro、GPT-6 Luna、MiMo v2.5 Pro 等 | **推荐，小。** 提高离线/缓存失效时的覆盖和不同模型变体的区分，并逐字保持五份 edge 一致。缺 curated 不等于本地必为 $0，LiteLLM 仍可能命中；价表来源和云部署须单独验证。代理的 models.dev 价表继续独立 |
| **Claude 官方多账号的 Keychain/CLI 查找修复** | cc-switch [`6c998b4dc5`](https://github.com/farion1231/cc-switch/commit/6c998b4dc5) 与 [`fcd8f3bd45`](https://github.com/farion1231/cc-switch/commit/fcd8f3bd45)。本地 Keychain 仍在 stdin 超过 4032 bytes 时拒绝，OAuth MCP 较多时会阻止切换；mise shim 解析可选择补充 | **推荐，中等，macOS 使用时优先。** 优先评估原生 Keychain 写入方式；上游大数据改经 argv，会短暂暴露凭据，不能不经设计直接复制。现有环境已继承代理变量，cc-switch 的“全局代理传递”不是本地已证实的同款缺口 |
| **WorkBuddy AI 免费模型的独立限制提示** | 社区插件 [`f0ed150573`](https://github.com/magpie-community/plugins/commit/f0ed150573)：credits 未用却遇 429 的模型有单独日 token 窗口，本地 `quota()` 仅展示 credits/钱包 | **按需，中等。** 先显示供应商拒绝与其 reset；从本机日志重建的 token 上限是估算，不能冒充官方剩余额度。上游约 1e8 的 cap 来自实测，其他机器使用会造成误差，不能照搬固定数值 |
| **Skill 依赖目录与内容变更识别** | Magpie [`d6284bf8a0`](https://github.com/yetone/magpie/commit/d6284bf8a0)：区分 Skill 源文件与 node_modules/.venv 等安装产物。本地 Shared Skill 完整树指纹有 1 万项/64 MiB 上限，带依赖的目录可能无法移交 | **按需，中等。** 可以借鉴区分依赖和源文件、更新保留依赖；恢复完整性仍应验证完整副本。锁文件也可能是手工修改，不能无条件排除所有 lock 文件后宣称“无修改” |
| **模型指纹检测** | 社区新增 [Fingerprint](https://github.com/magpie-community/plugins/tree/622f950392a020de8800efa87fee4bb88a0e21f7/packages/fingerprint)，对比渠道同名模型的采样响应，保留路由和参考库信息 | **可选，中至大。** 适合经常使用第三方渠道的用户；显式启动才发送采样请求，独立本地证据，候选排名只能作为线索。可先通过已安装 Magpie 使用，无须立即做新插件宿主 |
| **Agent 活动面板** | 社区新增 [Agent Office](https://github.com/magpie-community/plugins/tree/622f950392a020de8800efa87fee4bb88a0e21f7/packages/agent-office)，显示 agent 活动、停止与完成状态 | **可选，中至大。** 可借鉴活动/子任务视图，先核对其日志扫描和状态判定；现有 Sessions 和桌面宠物并不等价，但日常价值低于统计与兼容修复 |
| **Devin / Factory 服务状态卡** | TokenTracker [`462d74b851`](https://github.com/xiufengsun/TokenTracker/commit/462d74b851)，本地 `ServiceStatusPage.jsx` 尚无这两项 | **可顺手，小。** 沿用现有官方状态源探测、超时和 unknown 表达 |

## 已覆盖、需另证实及暂不引入

- **已经覆盖**：Claude 多账号基础、DSH/OMP 基础管理与会话、MCP Hub 基础、共享 Skill 移交/恢复、Ultra Fast 别名、Codex 全局子代理设置和目录排序。它们是 10-29 完成项。
- Magpie 新增的 Kimi `always_thinking` / `dynamically_loaded_tools` / 默认 effort，本地 `kimi-accounts.js:parseModels()` 已支持；无需重复移植。
- cc-switch TOML 数组表修复：本地 `toml.js:scanLines()` 已区分 `[[...]]`，不是同款缺口；provider 编辑器的相互覆盖、IME 和模型列表重渲染修复需独立复现后才决定移植。本地已有两编辑器文本作为保存来源及三方合并，不能直接换回上游表单机制。
- cc-switch OMP 用量导入与 Magpie OMP subagent/advisor 归属可以用于补对照 fixtures；本地已有 OMP 全量扫描与归属处理，暂未证明漏计/重复计，不能作为新功能直接重接。
- cc-switch 的内置代理/Copilot Anthropic/Gemini 转换改动不移植第二套代理；适用的协议能力优先通过 CLIProxyAPI 或已安装 Magpie 获得。
- Magpie 数百个 usage/session 性能提交主要针对自己的二进制账本与 Go 页面配对。AiTool 已有异步队列读取、分页/fork 和有界正文缓存，可借鉴按来源失效、减少重复扫描；当前工作区还有用户的 Sessions 并发修改，不叠加未经对照的大改。
- EasyCLIProxyAPI 的响应式导航、账号卡状态、配额底栏、页面滚动复位可选择性借鉴。本地 reader 返回列表会保留状态，不能对所有导航强行滚到顶部。整套主题/壁纸可后续做统一设计，当前收益低于主列表。
- EasyCLIProxyAPI 新会话删除备份涉及新的写操作，本地 CLI 会话定位是只读；本轮不扩成删除器。
- Magpie 社区的 ZCode 自动签到/赠金领取、WorkBuddy 开场重写和过滤拒绝文本移除不随协议更新引入。AiTool 继续保持调用指令与真实拒绝语义。新增 memory hooks、遥测/会话录制、发布/SEO/赞助与整套替代网关也不在本轮范围。

## 推荐实施顺序

1. 单独升级和验收 v8.0.48，再接结构化数值明细/TTL；不要与统计修复混成一个无法定位的改动。
2. 同批修 Codex 统计一致性、Qoder 百分比/缓存、ZCode 窗口/缓存与 Kimi 响应兼容；保持共享队列与现有 fork 保护，统计改动连续两次 sync 验证。
3. OpenCode provider V2 字段、WorkBuddy 两版显示、固定定价、Claude Keychain 健壮性。
4. MCP 逐服务器直连与 DSH Web/Desktop 联动；官方 DSH 登录单独验收。
5. 按使用需求选择 Skill 依赖处理、免费模型限制、指纹检测与活动面板。

## 证据与验证边界

六个 compare 的 **611 条提交清单完整分页读取**，重点审阅提交 patch 与固定 SHA 原始源码，并对照本地实际代码。Magpie 和社区插件的 aggregate compare 文件列表均达到 GitHub 300 项上限，因此只声称模块筛选与重点审阅，不声称全量审完每个文件。

Node 24.22.0 的临时合成检查确认 Qoder 25%→0.25%、Kimi 月 code/camelCase/数字 reset 遗漏、Codex 队列 42 与 Sessions 60 的差异，以及核心 1h cache-write 字段在 tokens 重建时丢失。检查仅使用虚构对象和临时日志，没有读取真实账号凭据、登录、查询额度、调用推理或启动新版核心。

本轮只新增本评估及索引，未运行业务全量测试、未改版本或安装本机核心、未部署共享云 edge。候选实施后仍需相应定向/全量验证和平台实测，历史实施文档的测试结果不代表这批更新已经验证。
