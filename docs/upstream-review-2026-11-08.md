# 五上游增量评估 — 2026-11-08

**建议先修 DSH 分叉重复计量、WorkBuddy 日志漏读、Codex 旧桶/游标迁移与账号刷新覆盖，再引入核心 8.0.60 和管理增量。** 本轮最有价值的新功能是输出速度双口径、健康检查里的模型启停、Claude 缓存期限设置，以及 Antigravity 独立 Argon 周额度。

AiTool 对照提交为 `50b662e`（`dev`），已经包含 [11 月 6 日融合](upstream-integration-2026-11-06.md)。本轮从那份评估的固定主线 SHA 往后比较，没有重复把正文搜索、Cursor Connect、Skill 备注等已实施能力当作新功能。本轮仅增加评估文档和索引，未修改业务代码、安装核心或操作真实账号。

## 固定快照

北京时间 **2026-11-08 19:01 起**查询 GitHub，固定主线 SHA 与最新正式版提交；后续变化不在本轮范围内。提交清单完整分页读取，合计 **432 条**，其中五个基座项目 **377 条**，Magpie 社区插件补充 **55 条**。合并、发布、文档及撤回也计入清单。

| 上游 | 已融合比较起点 | 本次主线 SHA | 最新正式版 / tag SHA | 增量 |
| --- | --- | --- | --- | --- |
| [TokenTracker](https://github.com/xiufengsun/TokenTracker) | `6ec5473b569ba36b64d477dd238dc06593a67b08` | `68c22580e0a62152cc7cfa2c476e36bf216904dc` | [v1.5.15](https://github.com/xiufengsun/TokenTracker/releases/tag/v1.5.15) / 同主线 | 32 |
| [cc-switch](https://github.com/farion1231/cc-switch) | `deb6d5a19210f79ee8e9fc8af92429e85604bf6b` | `b184a88c99428571d718d10d1a1403e9502cd28b` | [v4.0.27](https://github.com/farion1231/cc-switch/releases/tag/v4.0.27) / `26629ff49f0ca3c2ea9fee426ce8e911d52d2a85` | 31 |
| [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI) | `3410b88794804588c6ef6c790b17de68fd7c1120` | `c199047193fe550fed15059c4401da186ee13598` | [v0.3.90](https://github.com/router-for-me/EasyCLIProxyAPI/releases/tag/v0.3.90) / `7c95b2c35829d8468994db20812e5806ec24496f` | 122 |
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | `e5e6ad1e1b91fc20ab9964e6fb22c0c269b9d882` | `91e0dee827abf476f9f86246f68c500a112f7155` | [v8.0.60](https://github.com/router-for-me/CLIProxyAPI/releases/tag/v8.0.60) / 同主线 | 19 |
| [Magpie](https://github.com/yetone/magpie) | `80ae904c23221cfc3d39e77931b144b9f5d9d1cb` | `c66cdbea974a7ace0d6b1ea5a2854289ae8a0dbd` | [v0.1.3322](https://github.com/yetone/magpie/releases/tag/v0.1.3322) / `a5c97cd83a6175a2a8456811127055f762eede71` | 173 |
| Magpie [社区插件](https://github.com/magpie-community/plugins)（补充来源） | `35ddd0d9bc92ee12fef33bf5d1731fc47ce21184` | `7e01fa8118892c947a64304060f9b689efb5c1be` | 各插件独立版本 | 55 |

cc-switch 正式版之后还有 **10 条**主线提交，包含 Argon 周额度、无文件 ID 的 Codex fork 校验和工具安装进度；Easy 正式版之后 **5 条**，包含下载重试与减少 ZCode 历史扫描；Magpie 正式版之后 **1 条**下载回退。本报告明确区分正式版和这些主线候选。

## 第一批：已确认本地存在的差距

以下探针使用 Node **24.22.0**、独立临时目录和合成数据；数值说明代码行为，不代表用户真实账本已经发生相同比例的错误。

### 1. DSH 分叉历史去重与保守纠正 — 高优先级 / 中到大

来源：TokenTracker [`f1fdd150e2c5`](https://github.com/xiufengsun/TokenTracker/commit/f1fdd150e2c5)，最终历史保留修正 [`cf29548d5d1c`](https://github.com/xiufengsun/TokenTracker/commit/cf29548d5d1c)。

本地 `extractDshSessionUsage()` 只使用逐文件 seq 水位，没有识别 `isSeeded`、`session/end-seed` 或继承消息的跨会话身份。一份父日志和 20 个分叉，父调用 4,120 Token、每个分叉新增 10，应为 **4,320**；当前得到 **86,720**，计入 41 个事件而非 21。第二轮零新增，说明现有幂等检查不能发现稳定的重复归属。

接入 `rollout.js` 的 DSH 提取/增量链及 `sync.js`：识别完整继承边界，持久化消息归属，保留真实无 ID 事件；已有 session contribution ledger 继续使用。历史纠正必须有可验证的原始完整前缀、身份和替换证据，缺失/损坏/裁剪日志保留旧量并延迟修复。追加桶纠正快照，不能重置共享队列或直接用上游解析器替换现有迁移。

### 2. WorkBuddy 完整日志游标与异常时间 — 高优先级 / 小到中

来源：TokenTracker [`d7228d0bfa11`](https://github.com/xiufengsun/TokenTracker/commit/d7228d0bfa11)、[`529227df2876`](https://github.com/xiufengsun/TokenTracker/commit/529227df2876)。

本地总量读取仍使用 `readline`，最后把 offset 提交到重新 stat 的文件大小；项目读取已使用有界物理记录 scanner。样例第一次写一条完整记录和第二条的半行：安全 offset 应为 **180** 字节，实际提交 **269**；补齐第二条后新增事件为 **0**，总量 **120** 而非 **240**。`timestamp:1e20` 还会让 `toISOString()` 抛 `RangeError: Invalid time value`。

总量/项目两条链统一到已存在的完整记录读取器，按实际消费字节提交；保留超长记录/UTF-8 边界、响应 ID 去重、SQLite/trace 互斥。补齐尾部、读取中断后的恢复和 Date 可表示范围检查。读取错误只能保留已安全处理的前缀，不能吞掉回调或解析器错误。

### 3. Codex 已压平旧桶与游标 metadata 误迁移 — 高优先级 / 中

来源：TokenTracker [`c3b8643ccb84`](https://github.com/xiufengsun/TokenTracker/commit/c3b8643ccb84)、[`e0a5bf04856a`](https://github.com/xiufengsun/TokenTracker/commit/e0a5bf04856a)。

- `preserveCodexModelBuckets()` 未区分“仍有 named buckets”与“只剩压平 unknown，但队列已有正确 named rows”。以队列 named=100、旧桶 unknown=100+groupQueued 为例，空日志升级又追加 **1 条 unknown=100**；第二轮稳定，但错误副本已经产生。应只清理此类旧 marker，保留已正确的队列；仍有 named buckets 的旧组继续正常拆分。
- `cursor-store.js:sameFingerprint()` 比较 `ctimeNs`。临时 v2 store 已保存 `marker:new-v2`，只对旧 `cursors.json` 执行 chmod，重新打开后 marker 回退成 **legacy**。采用内容可能变化的 dev/ino/size/mtime 判断，避免权限/xattr/备份操作把旧快照导回；不要因此弱化原生日志替换和 Codex fork revision 的校验。

这两项应与已有 observed 归属修复一起回归，覆盖旧 schema、named/unknown 混合桶、Fast/Ultra Fast/cache 子集及连续两轮 sync。

### 4. Gemini 3.x Flash 价格归属 — 高优先级 / 小到中

来源：TokenTracker [`42102e024e88`](https://github.com/xiufengsun/TokenTracker/commit/42102e024e88)。

本地 `pricing/matcher.js:normalizeAntigravityModel()` 仍把 `gemini-3.5-flash` 和 `gemini-3.8-flash` 都映射到 **gemini-2.5-flash**。探针得到相同旧价：每百万 input **$0.30**、output **$2.50**、cache read **$0.03**。

保留 3.x Flash 模型身份，并核实官方 SKU/生效日期后补 curated 和五份 edge 的一致匹配。上游本次新增 3.5 Flash 和 3.6/3.7/3.8 Flash，其中后者标注截至 **2026-12-31** 的 introductory Standard 价；本轮没有独立核验官方价表，不能把上游临时价长期固化。cyber/tts/lite/image/live 及未知后缀不能统一继承 Standard。Proxy models.dev 与统计定价仍是两套来源，分别检查。

### 5. Codex 切号期间刷新不能覆盖新登录 — 高优先级 / 中

来源：Magpie [`04ed05733eba`](https://github.com/yetone/magpie/commit/04ed05733eba)。

本地 `codex-token-refresh.js:persistRefreshedAuth()` 使用刷新开始前的 `currentAuth` 直接原子覆盖 auth.json；`usage-limits.js` 的调用也没有在写前重新核对登录。临时文件已为 **账号 B**，把账号 A 的旧快照和刷新结果传入，最终文件变回 **账号 A**。

刷新写回需绑定请求开始时的登录/refresh grant，在原生配置锁和当前文件 revision 下重新核对；切号、登出或其他进程已轮换时保留当前文件，并让额度查询重新读取当前身份。原子写只解决撕裂写入，不能解决旧结果覆盖新账号。与 Provider Switch 的官方登录 stash、所选 Codex 目录和 client reload 状态一起验证。这是本地官方额度刷新链；升级外部代理核心不会替它修复。

### 6. Codex 目录绝对路径与软链接写入 — 高优先级 / 中

来源：cc-switch [`13af7fc946e1`](https://github.com/farion1231/cc-switch/commit/13af7fc946e1)、[`92ca821e4ef7`](https://github.com/farion1231/cc-switch/commit/92ca821e4ef7)。

- `targets.projectCodex()` 探针输出 `model_catalog_json="aitool-model-catalog.json"`。上游修的是较新 Codex 自定义权限/plan 的严格绝对路径重读。应按**所选原生配置目录**计算绝对 sidecar 指针，兼容旧指针归属/移除；WSL/UNC 需按运行客户端所在文件系统处理。本轮确认本地输出，未启动原生 Codex 复现报错。
- `provider-switch/api.js:writeLiveFile()` 使用通用 `writeFileAtomic()`。临时配置软链接 `settings.json → real-settings.json` 经该原语写入后，**链接变普通文件，真实目标仍是 old**。普通 live 配置应写最终目标并保留链接；锁、revision、备份、恢复也要绑定实际文件身份。独立私有账号/credentials 路径继续遵循现有拒绝重定向的规则，不能全局放开跟随链接。

### 7. Argon 独立周额度与 ZCode 手动模型预算 — 中高优先级 / 小到中

来源：cc-switch **主线** [`4aa554ad2f89`](https://github.com/farion1231/cc-switch/commit/4aa554ad2f89)、Easy **正式版内** [`d21d3f4dd25b`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/d21d3f4dd25b)。

- 本地 Antigravity 泛化 parser 会读到 `gemini-argon-wtu-weekly`，但把它和普通 Gemini weekly 放入同一 slot、显示同类标签。样例普通 Gemini 周用量 **20%**、Argon **100%**，汇总 Gemini 周用量被覆盖成 **100%**，Gemini 5h 还被误标为 weekly blocked。新增独立 bucket 身份/标签/缓存字段；独立模型额度不阻断整个模型族。
- `zcode-native.js:validate()` 对手动 model rule 缺 `config.optionSpecs.maxOutputTokens.max` 仍接受。上游说明缺字段会令 ZCode 拒绝整份自定义配置。保存时检查必填项，优先显式值和可验证目录能力；未知时要求补值或采用经版本验证的受限默认。上游 fallback 为 **128,000**，它不是所有模型的真实输出上限；本轮只确认本地接受缺字段，未验证原生 ZCode 运行。

### 8. 长历史同步不被 HTTP 等待期限反复终止 — 高优先级 / 中

来源：TokenTracker [`04ffbc6fce4f`](https://github.com/xiufengsun/TokenTracker/commit/04ffbc6fce4f)。本地 `local-api.js:runSyncCommand()` 仍在 **120 秒**后向同步子进程发送 SIGTERM；大量历史扫描若超过此期限，可能每次都在提交游标前被终止。源码确认仍有该生命周期差距，本轮未运行超过两分钟的真实扫描。

将 HTTP 等待期限和子进程生命周期分开：请求及时返回“仍在后台同步”，任务在现有 sync lock 下完成并持久化，界面/原生客户端读取真实任务状态。账号变化、退出和明确取消仍终止对应任务，云上传继续遵守 opt-in/generation，不能简单删掉所有超时或失去账号撤销控制。Windows publisher 的重试/刷新和任务去重一并调整。本地冷初始化已经在 HTTP listen 后的 worker 完成，TokenTracker 另一项 startup 排序改动无需重复移植。

## 第二批：核心更新和新增管理能力

### 外部核心 8.0.60 — 高优先级 / 联调中到大

当前 `core-version.txt` 为 **8.0.58**。下载器可解析更新的正式版，所以 pin 表示安装基线，不能据此判断用户实际安装版本。保持独立二进制，先隔离验证再更新基线。

本次 19 条提交的主要收益：

- [`68cd75724e4d`](https://github.com/router-for-me/CLIProxyAPI/commit/68cd75724e4d)、[`5f38d5572c43`](https://github.com/router-for-me/CLIProxyAPI/commit/5f38d5572c43)：Codex 刷新结果不确定时不重放旧 grant，恢复期间仍可使用有效 access token；新增持久 journal 和恢复状态。
- [`374056f28bfa`](https://github.com/router-for-me/CLIProxyAPI/commit/374056f28bfa)、[`277628193f54`](https://github.com/router-for-me/CLIProxyAPI/commit/277628193f54)：ToolSearch deferred tools 和会话中途 Responses system items 保持缓存前缀；另有 nested custom tools、小输出预算修复。
- [`c5251b57b3fa`](https://github.com/router-for-me/CLIProxyAPI/commit/c5251b57b3fa)、[`e6931d51e328`](https://github.com/router-for-me/CLIProxyAPI/commit/e6931d51e328)：Gemini/Antigravity 多段块的 reasoning/text 不丢失，独立 Claude effort 转 OpenAI 保留。
- [`ce38c75c624d`](https://github.com/router-for-me/CLIProxyAPI/commit/ce38c75c624d)、[`91e0dee827ab`](https://github.com/router-for-me/CLIProxyAPI/commit/91e0dee827ab)：Claude message_stop 后正确收尾以复用连接，图片流的 SSE keep-alive 不插入半行。
- [`0559fa3cfd57`](https://github.com/router-for-me/CLIProxyAPI/commit/0559fa3cfd57)、[`482efbf5a777`](https://github.com/router-for-me/CLIProxyAPI/commit/482efbf5a777)：凭据列表提供 `oauth_provider`，多入口插件登录可识别真实 portal。

扩展现有 core smoke，重验四协议 JSON/SSE、取消、RESP/账本连续性、ETag、缓存前缀/工具往返、多段流及两个插件 ABI。新 `.codex-refresh/` journal 位于 core auth 目录，并包含敏感恢复 receipts；未来备份/迁移/恢复要保留其完整历史和私有权限，不能只搬单份凭据或删 journal 后重试。界面可显示“需要恢复/重新登录”，不能把结果不确定当成普通网络错误无限刷新。本轮未运行 8.0.60 二进制。

| 候选 | 本地差距和建议接法 | 优先级 / 工作量 |
| --- | --- | --- |
| **输出速度双口径与统一统计** | Easy [`37a792ace144`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/37a792ace144)。本地 Requests 的 `formatSpeed()` 只有 output/总耗时；已有 TTFT。新增“首字后生成”和“整段耗时”，明细/汇总/导出统一选择；汇总使用输出总量÷合格时间窗总量，剔除失败/取消/空输出/缺计时，首字后窗保留 100ms 下限，短回复仍可计入。模型名/effort 显示也可顺手核对，但 Token composition 必须继续按本地 executor 语义，不能直接照搬 Easy 的统一 input 扣缓存公式。 | **中高 / 中** |
| **健康检查直接启停模型、统一排除规则入口** | Easy [`3dce657fad0c`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/3dce657fad0c)、[`705179502a31`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/705179502a31)。现有 health dialog 偏检查，模型排除在别处编辑；增加当场停用故障模型、批量显示/隐藏及明确的 provider/credential 范围。保留 wildcard、native group/per-key overrides、ETag 和失败回滚。上游用文件名前缀选凭据、异常返回零的批量同步不直接复制；本地按权威 runtime identity 选择，并报告部分失败。 | **中高 / 中** |
| **Claude 主会话/子代理缓存期限** | Magpie [`9ed0f1fa497a`](https://github.com/yetone/magpie/commit/9ed0f1fa497a)。当前有语言/argv 管理和 1h cache-write 计费子集，没有对应管理入口。可管理原生 `promptCacheTtl` / `subagentPromptCacheTtl` 的 5m/1h，说明 env 优先级、按所选目录最小写入。先确认安装的 Claude 版本支持；代理层保留客户端 cache marks，不能修改正文以强推期限。 | **中 / 小到中** |
| **额度账号备注、紧凑列表、安装/下载进度** | Easy [`e30e45722928`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/e30e45722928)，cc-switch **主线** [`810775eb2119`](https://github.com/farion1231/cc-switch/commit/810775eb2119)。已有 tags/备注与核心下载进度，只补额度卡片复用备注、紧凑视图和缺失的排队/阶段/取消状态。Easy **主线** [`c199047193fe`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/c199047193fe) 的短暂下载失败重试，可增加有界退避、取消、重试后重新校验字节/hash；不接上游应用发布渠道。 | **中 / 小到中** |
| **Antigravity 会话元数据与 Insiders** | Magpie [`24dc1651b06f`](https://github.com/yetone/magpie/commit/24dc1651b06f)、[`a1774d123575`](https://github.com/yetone/magpie/commit/a1774d123575)、[`04aabf3a0130`](https://github.com/yetone/magpie/commit/04aabf3a0130)。从 `conversation_summaries.db` 读原生标题/preview/workspace，纳入 `antigravity-insiders/conversations`，改善当前 brain/gen_metadata 辅助路径的覆盖。先做真实 schema fixtures 和已有 JSONL/core 去重；数据库正文仍加密，只承诺明确可读的元数据/用量。WAL/summary 变化、stable/Insiders 同 UUID 要有独立 revision/身份。 | **常用 agy 时中高 / 中到大** |
| **无查询接口渠道的手动余额** | Magpie [`f8525323dd32`](https://github.com/yetone/magpie/commit/f8525323dd32) 及后续多 credit/到期/币种更新。可录入本地余额、币种和到期批次，按录入后已归属该 upstream key 的本地成本递减。明确显示“本地估算”，不同 key/重置/改价隔离，不能当成供应商真实余额自动停用。当前自动余额查询和 source hash 可复用。 | **中 / 中到大** |
| **按调用方限定 MCP 工具和并发** | Magpie [`d55881730de9`](https://github.com/yetone/magpie/commit/d55881730de9)、[`e215d335a669`](https://github.com/yetone/magpie/commit/e215d335a669)。AiTool 已有按 app/server 工具过滤，Hub 只有独立单 Bearer；调用方白名单/并发属于新增能力。先在 Hub 建立独立 key scope、tools/list 与 tools/call 一致授权，再做受限等待和取消释放。Proxy key 的推理并发需核心支持或完整入口控制，不能只限 extension adapter 后宣称全代理已限制。 | **多客户端共享时中 / 大** |
| **Antigravity CLI ACP 作为可选上游** | 社区 **agy-cli 0.1.2** [`03ab6d66f413`](https://github.com/magpie-community/plugins/commit/03ab6d66f413)。通过已安装的 `agy acp`、原生登录、会话 resume 和客户端工具桥接提供模型；当前 agy 配置切换不等价于该推理来源。优先经已安装 Magpie 受管上游接入，发现/登录/启动仍为显式操作。按 ACP 实际提供的模型交集，不把 `agy models` 全表当成可代理目录；工具 exactly-once、取消、会话恢复和原生 agy/cliproxy 计量去重需专项。 | **按需 / 大，独立阶段** |

## 已有、适合复核或暂缓

- **正文搜索、Cursor 浏览器连接、Skill 手动标志/备注/同源新增发现、DSH 自定义根/headless、Grok 终端**：已实施，不重复移植。cc-switch v4.0.27 发布正文搜索只是上游正式版追上了此前主线。
- **共享 last-good 缓存 helper**：TokenTracker 本轮有正式实现和 generation/identity 后续修正，本地已有异步 `scoped-limits-cache.js` 及各来源缓存。可逐条抽取共用契约和回归，不整体替换成另一套缓存，不因为抽象合并丢掉当前目录/账号/reset/认证拒绝保护。
- **Skill Python bytecode**：本地已忽略 `__pycache__` 等 runtime 目录；探针仅证实独立 `script.pyc` 仍改变 hash。参考 cc-switch [`5bfca714f0e2`](https://github.com/farion1231/cc-switch/commit/5bfca714f0e2)、[`747b13278693`](https://github.com/farion1231/cc-switch/commit/747b13278693) 补 `.pyc/.pyo` 及旧 hash 兼容，继续保留 lockfiles 和真实源码变化；不重复实现已存在的运行依赖目录保留。
- **外部模型能力目录**：Codex 已有目录导入/模板/能力校验；Easy 新增不能称为本地全新能力。可明确扩展到 ZCode 原生 rule 的校验/必填预算，保留显式 override 和未知模型能力。
- **Codex 无文件 ID fork 校验、Windows Pi 探测、Linux 托盘/DPR**：有参考价值，但本地 fork/revision 与宿主实现不同。先针对相应平台建立 fixture/原生复现，不复制 cc-switch 的另一套 fork 账本或仅从同名提交认定缺口。
- **WorkBuddy 0.2.25/0.2.26**：本地已保留用户指令，没有对应的 DSH 字符串重写，故无需引入“隐藏名称”中间件；声明模型的原生 reply limit 可补到 adapter catalog，并在请求前按已验证能力校验预算。
- **取消状态、cache-read 比例、标签、MCP 工具过滤、目录发现和管理 ETag**：本地已有基础能力，按真实缺失字段/展示补齐，不再造第二套数据模型。Magpie 的逐请求上下文曲线必须有真实请求快照，不能从半小时累计 Token 推断 context occupancy。
- **精选商店、俄语整套翻译、应用更新渠道、远程自动更新、正文记忆/脱敏/输出重写中间件及共享云改动**：当前收益低于已复现问题；个人 fork 不接上游发布体系，不部署上游拥有的服务。
- **已撤回提交**：Easy `c23d2c7d2591` 的合并 provider model definitions 被 `fa2e22908e46` 撤回，不当作最终功能挑入。

## 建议实施顺序与验收边界

1. **统计正确性**：DSH seed/身份/保守修复，WorkBuddy 完整记录，Codex flattened/groupQueued 和 ctime，长历史同步任务生命周期；每项隔离连续两轮 sync，确认总量、归属、迁移及其他来源稳定。
2. **账号与配置正确性**：Codex 刷新写回防切号覆盖、目录绝对指针、普通 live 文件软链接保留；Argon 独立额度、ZCode 手动预算。私有 credentials 路径、外部编辑和恢复 receipts 一起验收。
3. **定价与核心**：独立核实 Gemini SKU/日期，五份 edge parity；8.0.60 实际二进制 smoke/插件 ABI/journal 恢复后更新安装基线。
4. **管理效率**：TPS 双口径、健康检查模型启停、额度备注/紧凑视图、缓存期限和有界下载重试；复用已有组件与本地化，做 API/浏览器验证。
5. **按使用扩展**：Antigravity 元数据/Insiders → 手动余额 → MCP 调用方隔离/并发 → ACP 上游，各自独立实施，不把未验证能力并入已完成清单。

证据保存于 `/tmp/aitool-upstream-review-20261108-gmf5fgdx/`：六份快照/完整提交列表、59 份重点 commit patch、16 份固定 SHA 源码、`probes.cjs` / `probe-results.json`、`additional-probes.cjs` / `additional-probe-results.json`，以及 SHA-256 manifest。一个 Codex 测试源码 contents 下载失败，改从已取得的新增文件 patch 核对并构造等价探针。

Magpie aggregate compare 文件清单达到 GitHub **300 项上限**；重点文件逐提交和固定 ref 另取。因此本轮是完整提交清单加重点模块审阅，**不是全部上游逐文件审计**。未运行完整业务测试/生产构建，未验证真实供应商、Windows/macOS/WSL、Codex/ZCode 原生运行、agy ACP 或 8.0.60 二进制；本轮只有文档变更和隔离行为探针。
