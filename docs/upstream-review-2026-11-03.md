# 五上游更新评估 — 2026-11-03

对照 checkout `66e050cfa743c49aa3d34aca8f143a3ee73b9e96`、当前工作区已有的 [10-31 实施](upstream-integration-2026-10-31.md) 和实际源码。10-31 融合尚有未提交文件，本评估把它们视为已存在的实现，不把其中的功能重新列成待接入项。本轮只增加评估和索引，没有改业务代码、升级本机核心或操作真实账号。

**建议下一轮先做核心、统计和配置兼容，再完善额度可靠性，最后做凭据分组与管理体验。** 最值得引入的是 CLIProxyAPI v8.0.53、Pi 官方子代理统计、OpenCode 2 的 `providers` 容器、隐藏额度卡停止查询、Qoder 缓存状态修复和 WorkBuddy 短请求思考修复。新功能中，凭据标签/批量操作、DeepSeek 余额卡、Kimi 原生 TOML 编辑和路由优先级管理的收益较明确。

## 固定快照

北京时间 2026-11-03 21:39–21:48 查询 GitHub 并固定主线 SHA；正式版另行解析 tag。比较起点采用 10-31 已融合快照。新提交数包括合并、文档、发布和重复合并历史，不代表可移植功能数。

| 上游 | 10-31 起点 | 本次主线 SHA | 最新正式版 / tag SHA | 新提交 |
| --- | --- | --- | --- | --- |
| [TokenTracker](https://github.com/xiufengsun/TokenTracker) | `a9ef316fbe58cf594dbefa7cdbfd5f71cfa212f1` | `ce8bc2da3d341d3280a5a86a2525b185835f1410` | v1.5.4 / `1cbd77c5311ea8cbc795f956c17eef77fc5aaf0c` | 29 |
| [cc-switch](https://github.com/farion1231/cc-switch) | `e49d12a5f90b70107cc4e69b6621d2e218524890` | `7afceec14b977ecc2f4373e8ffb40e7223b435ac` | v4.0.25 / `a3eafa408ae679db2e3401fca767ed2b89d9a2b2` | 63 |
| [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI) | `64677d4b0fd275cf3c397c0d4b965a91dfc99cf7` | `68bfd04102c5171218214ae2440a7a02c5726fb2` | v0.3.68 / 同主线 | 124 |
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | `dbb706215a3afd2f0ea3c96482d4233856466caa` | `01b24f1f95dc9b309765212c52b25b25e005ff01` | v8.0.53 / 同主线 | 76 |
| [Magpie](https://github.com/yetone/magpie) | `1e15a7a3b971a3938e0b8c4f57c12fb97bfd9f0d` | `93b1b49047edb27f736a98bdb2c3a0c216247d28` | v0.1.2861 / `f168dd27848b2c7daeb95b20150eed122110949f` | 744 |
| Magpie [社区插件](https://github.com/magpie-community/plugins) | `622f950392a020de8800efa87fee4bb88a0e21f7` | `7ea611975a40675a6b8e70cb26bba2b4525304d0` | 各插件独立版本；WorkBuddy 提交已到 0.2.20 | 120 |

TokenTracker、cc-switch、Magpie 的主线都有正式版之后的提交；评估中的这些候选不能全部说成正式版功能。

## 优先引入

### 1. CLIProxyAPI v8.0.48 → v8.0.53（高优先级，实施少、验证中等）

本地 `core-version.txt` 为 v8.0.48。通过升级外部核心可获得：

- [`95f125ff`](https://github.com/router-for-me/CLIProxyAPI/commit/95f125ffd04c2ab086ca3f8137c0a9ab185a3237)、[`e5827065`](https://github.com/router-for-me/CLIProxyAPI/commit/e582706557b22a4deeaa640f7d465432f7d91a0c)：缺少续期凭据或被禁用的凭据不再反复自动刷新；需要重新登录的状态保持隔离。
- [`01b24f1f`](https://github.com/router-for-me/CLIProxyAPI/commit/01b24f1f95dc9b309765212c52b25b25e005ff01)：转换请求时保留并传递 Codex `max_output_tokens`，避免客户端输出预算丢失。
- [`00b76771`](https://github.com/router-for-me/CLIProxyAPI/commit/00b7677102fa6e3b1a2c2fa90c13458beaffd1b0)、[`3ac38498`](https://github.com/router-for-me/CLIProxyAPI/commit/3ac384983ea2f2dcc8f198ab8fbca0a661036c5b)：保留 developer 角色和并行工具结果；[`be864305`](https://github.com/router-for-me/CLIProxyAPI/commit/be8643051801879ac5b7147604b1d8db4bae73a6) 修复 Claude 工具结果里的图片转 Gemini。
- Antigravity OAuth scope、空 system part、重复工具结果及拒绝状态转换修复；插件流分帧、归属、销毁竞态和禁用状态保留修复。
- [`bf834311`](https://github.com/router-for-me/CLIProxyAPI/commit/bf834311e6d648efbd457ca7d2c7c740fec04ead) 及后续最终态：API key 上游连接池。可逐组、逐 key 显式启用，key 之间不共享；可配置空闲期限和连接数。适合长时间反复访问同一渠道，收益需要实测。

继续采用独立二进制，不移植第二套协议核心。先用 `scripts/acceptance/proxy-core-smoke.cjs` 隔离验证 JSON/SSE、输出预算、取消、RESP、ETag/If-Match、凭据状态和账本连续性，再改安装基线。连接池入口可以作为升级后的第二步，保持组默认与逐 key 覆盖回读完整，不能把新字段在保存时丢掉。修改 pin 不代表用户已安装的核心被升级。

### 2. Pi 官方示例子代理用量（高优先级，中等）

来源：cc-switch [`69b41cdb`](https://github.com/farion1231/cc-switch/commit/69b41cdbe85cfa42817fc5146191256d3cfb8b13)。官方 `subagent` 示例用 `--no-session` 运行子进程，用量只存在父日志 `toolResult.details.results[]`，没有可独立扫描的子日志。

本地 `parsePiLikeIncremental()` 只处理 `message.role === "assistant"`。临时 fixture 中主调用 **7 tokens**，官方子代理 **46 tokens**，实际队列只有 **7 tokens**；第二次解析无新增，说明子代理并非稍后会补计。

建议严格识别 `toolName:subagent`、`mode:single|parallel|chain` 的官方结果结构。优先取每条子 assistant 的 usage；只有缺少明细时才取结果汇总；两者不相加。带 `sessionFile` 的第三方子代理交给原有独立文件路径，避免重复统计。保留孩子的 provider/model、原始时间和稳定去重身份，并覆盖总队列、项目队列、会话估算与升级回填。OMP 的子代理已有独立文件，不套用此规则。

落点：`src/lib/rollout.js` 的 Pi 专用读取入口及统计回归。迁移需要连续两次 sync 验证，不能直接清空整个共享游标。

### 3. OpenCode 2 的配置容器与原生模型结构（高优先级，中等）

来源：Magpie [`0ed9891d`](https://github.com/yetone/magpie/commit/0ed9891de0360315226d733e62157c35bf9ab362)、后续 [`d3de7e8f`](https://github.com/yetone/magpie/commit/d3de7e8f3e6af1856da11047040bc5bcd6927db3)。

10-31 已兼容单个 entry 的 `package/settings`，但 `additive.js` 的容器仍固定 `provider`。OpenCode 2 / OpenChamber 原生编辑器写的是 **`providers`**；同名 provider 同时存在时，新容器整项优先。临时 `providers`-only fixture 导入报 `No provider entries found in the live opencode config`。这会造成界面说已保存、客户端仍读旧项的一类问题。

建议贯通导入、编辑、诊断、最小投影、删除和冲突检测：读取遵循原生优先级，写入跟随实际布局；同名但非 AiTool 拥有的项保留，不能看到代理地址就判定归属。还要处理 `aisdk:` package 前缀、`capabilities`、cost tiers、variants 数组及 `settings/body` 拆分，保留模型顺序和用户自定义变体。

落点：`provider-switch/additive.js`、`opencode-provider.js`、编辑器与本地代理预设。不是重复做 10-31 的 baseURL 兼容。

### 4. 隐藏额度卡停止全部后台查询（高优先级，中等）

来源：TokenTracker [`e88027c6`](https://github.com/xiufengsun/TokenTracker/commit/e88027c6145e800b28063bfa19a48e471b5ad3fc)。

AiTool 对 Devin、WorkBuddy CN/AI 及 Antigravity 已有选择门控，但普通 provider 的显示开关没有全部贯通后端获取链。当前聚合在解析选择后仍先读取 Claude/Codex 凭据，普通来源仍可继续联网。用户关闭不看的卡片后，刷新不应持续查询它。

建议把全部隐藏 ID 传给 API，在读凭据/IPC/刷新 token/发网络请求之前跳过对应来源。浏览器预加载、正在飞行的响应和 macOS 原生偏好也要同步清理，避免关掉后旧结果又出现。按规范化选择集合隔离缓存和 single-flight，并给选择缓存设上限，避免多来源组合无限增长。

落点：`use-limits-display-prefs.*`、`use-usage-limits.ts`、`lib/api.ts`、`local-api.js`、`usage-limits.js` 与 Swift 额度偏好链。

### 5. 请求数展示、未定价标记和速度档位拆分（高优先级，小至中等）

来源：TokenTracker [`9549cdda`](https://github.com/xiufengsun/TokenTracker/commit/9549cdda1fb1322c9507c9243e63cc56e11f5ae1)、[`1782f9a2`](https://github.com/xiufengsun/TokenTracker/commit/1782f9a2fcd3d4eba84b76d96d5582383da512db)、[`2af6ec08`](https://github.com/xiufengsun/TokenTracker/commit/2af6ec084e5b826e6d5d2669b49b0da7b55a9000)。

- **零 token 调用仍显示请求数**：本地 `buildFleetData()` 用 `totalTokens > 0` 过滤整个 provider。输入 `0 tokens / 3 requests` 的合成数据得到 **0 行**，即便解析器已经保留活动也看不到。应贯通 `conversation_count`，同时保留零 token provider 和 model；不由 credits 推算 token 或美元。
- **未定价不显示成确定的 $0**：当前数据已有 `pricing.status` / `costSource`，模型总览可增加未定价标记和部分费用说明。真实免费模型、供应商报告的费用、旧 API 缺字段不按未定价误标。
- **Standard / Fast / Ultra Fast 明细**：本地账本已有 priority/ultrafast 子集，但模型总览没有完整拆分展示。展示每档 token、调用数和成本，子集仍不是额外总量。

落点：`model-breakdown.ts`、`UsageOverview.jsx`、`CostAnalysisModal.jsx`、本地 model breakdown 聚合。可选云 account breakdown 的请求数新增还有 [`3e4aa1fb`](https://github.com/xiufengsun/TokenTracker/commit/3e4aa1fbd3a2f35f7ca41ce50d6cbfb2ab5b6312) 和数据库 wire 变更；本 fork 不拥有上游云，不能把本地界面完成说成共享服务已升级。

### 6. 额度缓存与过期赠额（高优先级，小至中等）

建议作为一批独立改动：

| 来源 | 本地差距与建议 |
| --- | --- |
| Qoder [`2e89e6f6`](https://github.com/xiufengsun/TokenTracker/commit/2e89e6f6ea99f1858c8e6eae51cf31e2dddf023c) | 本地刚写 **1 秒** 的 cache 回读仍是 `stale:true / source:disk-cache`，源信息没存。保留原来源与获取时间，用年龄判断新鲜度，解除 cache floor 把界面长期锁成 partial 的状态。 |
| WorkBuddy [`f837be28`](https://github.com/xiufengsun/TokenTracker/commit/f837be28a04e33fb82ec15fb738c6ea5241536cb) | 两版已拆卡，但缺 last-good 磁盘兜底。临时超时/5xx 时保留同账号、同版本、同团队范围的上次窗口，标明时间；401/403 与退订不被缓存掩盖。 |
| Cursor [`a30a1556`](https://github.com/xiufengsun/TokenTracker/commit/a30a1556fb2551414d2fb0afe20cd152bdb9f66e)、Kimi [`4805c9f8`](https://github.com/xiufengsun/TokenTracker/commit/4805c9f88cee612d3d40cd1667edf07a4889c55b)、Grok [`b259723f`](https://github.com/xiufengsun/TokenTracker/commit/b259723f71dfb185069cd8af81479b35a3850de8) | 本地没有这三套新增的持久 last-good 窗口缓存。按可证明的账号/credential hash 隔离，reset 后剥离旧窗口，凭据更换后不能拿旧账号额度。 |
| ZCode [`904bc4d0`](https://github.com/xiufengsun/TokenTracker/commit/904bc4d0c576fe3e9948ad1ce108fb48c5586a71) | 本地另一地区仍主要依赖有时限的日志扫描。将已验证所属地区/套餐的只读快照持久化，避免超过日志扫描 6h 窗口后整节消失；个人 reset-card/start-plan 不跨区拼接。 |
| WorkBuddy [`6b676306`](https://github.com/xiufengsun/TokenTracker/commit/6b676306f62505de520eccd58175a967728e603f) 与插件 [`311d6286`](https://github.com/magpie-community/plugins/commit/311d62867c14947c0d03496959aa08e7b0aa6946) | 增加赠额最早过期时间/数量。本地桌面额度已区分套餐与资源池，代理扩展 `quotaOf()` 仍合计 package。优先共享额度解释，分开套餐、赠额和钱包，并保持两个查询入口各自来源。 |

### 7. WorkBuddy 短输出请求与国内估计窗口（较高优先级，小至中等）

来源：插件 [`d51bd50c`](https://github.com/magpie-community/plugins/commit/d51bd50cf6cb8950e427dfc1be6fad03ac5e163f)、[`33bb5fb2`](https://github.com/magpie-community/plugins/commit/33bb5fb2eff4c4f500a3884350ffa417f9edadf8)。

本地 `forward()` 在没有显式 effort 时无条件补模型默认档位。上游实际记录指出：标题/分类这类 `max_tokens:64` 请求可能全用在 reasoning 上、没有输出文本。建议输出预算在 1–1024 时不补默认 effort，覆盖 `max_completion_tokens`；显式指定的 effort 保留。改动适用于两版，需要模拟请求检查实际发出的 gzip 内容和 401 重试字节一致性。

本地估计窗口模块只接受 `workbuddy-ai`，国内版直接返回空。可增加按模型显示的 CN 窗口与同账号隔离；上游约 200M/日与 AI 100M/日都来自本机观察，只能作为可说明来源的估计，不据此阻止请求。有效日期/时区的供应商 429 仍优先，不能编造 reset。把新版本中“窗口仅展示”的最终态一起吸收。

### 8. DSH 配置文件实体去重与 MCP 原生兼容（中高优先级，中等）

- cc-switch [`c3adab30`](https://github.com/farion1231/cc-switch/commit/c3adab30420485e359aaa10907ac7fbb1d6f4f5b)：DSH Web/Desktop 目录可能是链接或 junction。本地临时 fixture 中 **列出 2 个 profile 目标，实际只有 1 个实体**。应在锁/预检/备份前按实体身份去重，或明确表达不支持该别名；不能重复投影同文件。现有 private-path 检查可能先拒绝链接，本轮未声称已复现上游相同的锁超时。
- cc-switch [`1cc2c732`](https://github.com/farion1231/cc-switch/commit/1cc2c7321395acff94afd00e126804b82dfa534e)：Pi MCP 补非法名字、`-`/`_` 归一化碰撞和不支持 SSE 的检查。按 app 验证后再启用/导入，SSOT 仍保留其他客户端可用的字段；“未安装就不创建配置”作为产品策略选择，不机械改变 AiTool 显式配置行为。
- Magpie [`c57ac416`](https://github.com/yetone/magpie/commit/c57ac416d3244db3c8efe17f54300f7c1cf11587)：Claude MCP 写入使用 Claude 自己的 mkdir/heartbeat 保存锁。AiTool 目前用通用 `withFileLock`，不能视为完整实现了 Claude 原生保存协议。可复用账号模块已有的原生锁方式，覆盖 MCP、Hub 投影和恢复，统一顺序与冲突说明。

### 9. 首次启动与 Sessions 聚合性能（中优先级，中等）

TokenTracker [`2e89e6f6`](https://github.com/xiufengsun/TokenTracker/commit/2e89e6f6ea99f1858c8e6eae51cf31e2dddf023c) 同时修首次启动：监听先建立，初始化后继续完成。当前 `serve.js` 仍在 HTTP listen 前等待 first-run init/部分 sync，Windows host 的 startup timeout 仍是 20 秒。建议补可见的初始化状态和健康检查，再后台完成初始化；不要只扩大超时。工作区已有 serve/Docker 修改，这项实施须在其上最小整合。

TokenTracker [`5afb70b0`](https://github.com/xiufengsun/TokenTracker/commit/5afb70b0a0695e39ad0f6c22808fa72b727a8d0a)、[`196eaf36`](https://github.com/xiufengsun/TokenTracker/commit/196eaf363b8ead3133577facbbab4a7a5ff2e61c)：Sessions 概览列表省略桶与模型明细、服务器按日期范围裁剪、聚合响应有界缓存、压缩协商。

AiTool 已有正文 preview/content、虚拟列表、异步读队列和分来源缓存；新增价值在 **统计会话列表接口**，不是重做只读 transcript reader。本地静态服务器已经支持现有 `.br/.gz` 变体，完整优化应核对是否生成变体、JSON 聚合是否压缩、`q=0/identity` 协商和缓存字节上限。先量化真实列表响应，再裁剪；自定义日期按浏览器时区保留原有语义。

## 值得新增的管理功能

| 候选 | 增量价值 / 本地状态 | 建议 |
| --- | --- | --- |
| **OAuth 凭据标签、筛选与批量管理** | EasyCLIProxyAPI [`9901fe5d`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/9901fe5d34ee50a694a0e5b770ff5ad6cbeb8c51)、[`c7d06072`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/c7d06072f6785c0629f40b76b89caed778493b70)。本地有备注/隐私模式，没有等价的标签分组 | 推荐，中等。适合账号多的用户；标签跟随真实凭据身份，批量启停继续用 runtime index，重名文件不能误操作。 |
| **DeepSeek API 余额卡 + DeepSeek/OpenCode 服务状态** | TokenTracker [`fc70e520`](https://github.com/xiufengsun/TokenTracker/commit/fc70e520bd30482aea805ff650a0da787de5466f)、[`cf4e113c`](https://github.com/xiufengsun/TokenTracker/commit/cf4e113c6846dbe752c8c9c1b823f2872bdf06dc)、[`7acee565`](https://github.com/xiufengsun/TokenTracker/commit/7acee56590aff97ccc80a1eb53a7af4e84326ace)。本地状态页仍明确缺这两项；DSH 官方账号已能查余额，但不等于通用 API key 余额 | 推荐，小至中。余额按币种区分充值/赠额，接官方 `/user/balance`；状态源由后端转发公开页面/JSON，保留 unknown，不把余额画成百分比额度。 |
| **Kimi 原生 TOML 编辑** | cc-switch [`3d4a3da3`](https://github.com/farion1231/cc-switch/commit/3d4a3da311f85c63c72eae5dd171ba284e9bd38b)。本地 Kimi 仍把 wrapper/models 显示为 JSON；MiniMax/OMP 已有 YAML 编辑 | 推荐，中等。只补 Kimi 与一致的错误定位、复制/保存语义，保留原生 aliases/default 指针和三方保存保护。 |
| **路由优先级阶梯 + 实时路由统计** | EasyCLIProxyAPI [`d395ac66`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/d395ac66db664b63fbd87742a0514e8b719c92b4)、[`2edfba4e`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/2edfba4eb5ef0274eea306c8775e2434dbfb215e)。本地已有规则路由和事件，但缺核心凭据梯队管理的可视化 | 可选，中至大。梯队映射原生 priority/weight，保存做 ETag 预检；沿用 body-free usage 作实时指标，不新增正文遥测。 |
| **本地/账号数据视图切换** | TokenTracker [`17ac6226`](https://github.com/xiufengsun/TokenTracker/commit/17ac6226dbeab99c5bfeefa58f2d89bf72dd1a00)。本地读取范围仍与云同步状态绑定 | 可选，小至中。已启用云的用户可以只切阅读范围；上传开关保持独立，默认关闭不变。纯本地使用收益较小。 |
| **MCP Hub 告知服务器用途、工具概况和机器名** | Magpie [`58a833f2`](https://github.com/yetone/magpie/commit/58a833f25436016b51d928e94e9059bbb134ef93)。本地只保留初始化能力，缺持久的有界介绍 | 推荐，中等。让客户端知道 Hub 有 DeepWiki/搜索等工具，减少盲目克隆或搜索；配置变化失效，只缓存 server/title/tool 元信息。 |
| **MCP 环境引用读取登录 shell/Windows 用户变量** | Magpie [`b3eb2640`](https://github.com/yetone/magpie/commit/b3eb26400c7308430fbf069ee589a7f4dd80373d)。本地 `${NAME}` 只查当前进程环境；桌面启动可能缺终端 profile 变量 | 推荐，中等。只在显式检查/调用时补缺失变量，进程环境优先，值只留内存，结果 fingerprint 同步失效。 |
| **外部 skills CLI 来源锁导入与更新** | Magpie [`6803d7d5`](https://github.com/yetone/magpie/commit/6803d7d51c637838c417671c09dc7f4a8818a5a0)、[`50be0751`](https://github.com/yetone/magpie/commit/50be0751ff2367f3ab78882d9b248213ea4b3c39)。AiTool 的更新主要依靠自己的 registry，外部安装项不能完整反向追溯来源 | 可选，中等。解析锁中的 repo/path，先证实目录归属再移交，不能用一条 lock 自动接管用户文件。可同批为主 Skills manager 补 Kimi/Pi target；provider-switch Skills 已有 Kimi 自有目录。 |
| **指纹检测固定具体上游账号** | 插件 [`529929fd`](https://github.com/magpie-community/plugins/commit/529929fd93432cbaf1e5e2d9a5cafb540383a733)。AiTool 已有路由快照、采样和导出，但客户端 key 不能证明核心后面的每条样本用了同一账号 | 可选，中等。先确认核心支持可靠的账号 pin；仅记录账号标识不能宣称已固定采样。没有 pin 能力时明确显示未知，不能直接套 `X-Magpie-Account` 到 CLIProxyAPI。 |
| **WSL 配置环境选择器、ZCode 模型目录** | EasyCLIProxyAPI 新增 WSL 目标选择和 ZCode 原生模型/思考设置。本地 WSL 统计与完整配置切换不是同一能力，ZCode 在主 Skills 页还是只读 inventory | 按使用需求，中至大。Windows/WSL 用户优先；ZCode 必须遵守本机版本 schema 与用户手改，不能把 Codex 设置模型原样写入。 |

## 已覆盖与本轮不直接引入

- 已有：本地多工具统计、只读 CLI Sessions、Claude/Kimi/DSH 官方账号、DSH Web/Desktop 基础、MCP 检查/Hub/direct、共享 Skill 移交与依赖保留、指纹检测和 Agent 活动页。EasyCLIProxyAPI 的新本地 usage 数据库与插件 Agent Office 的 3D 场景不值得因此再接第二套账本。
- Codex 子代理 `max_threads` 的全局设置、Terra 定价、npm Windows shim 基础处理已存在，不按上游的新发布重复立项。终端优先 PowerShell 7、安装失败后恢复等可按平台需求补充。
- Kimi 自有 Skills 目录已在 `provider-switch/skills.js` 实现；Magpie `ecdcbe48` 的目录修复不是这里的新缺口。但主 `skills-manager.js` 的目标注册没有 Kimi/Pi，可选择打通两个管理入口的能力差异。
- OpenCode Free 已使用 `/inference/openai/v1`，因此插件 0.1.20 的 endpoint 修复已覆盖；UA 仍是 `2.0.29`、project 是 `global`，可取插件 0.1.19 的当前客户端头、trace 和稳定 project identity。现有工具名往返已有基础，插件 0.1.22/23 的拒绝名称映射仅在对照实际差异后补，不能丢掉原工具名。
- cc-switch Codex fork idle-gap 和模型 alias 去重面向其账本及内置代理。AiTool 已有原生父链、分页、fork replay 和独立 cliproxy 来源，先做相同 fixture 对照，不以启发式代替现有逻辑；展示中也不能不经定义就合并 CLI 与 proxy 两个观察来源。
- cc-switch 的 Codex 提前耗尽保护与浏览器来源拦截依赖它自己的本地路由。AiTool 预算模块目前是监控，改成阻断是新策略，且需要核心提供请求前控制；本轮不直接搬一套代理。现有客户端 key、Hub 认证和本地写操作边界继续保持。
- 不引入会话删除/迁移写操作、自动签到/领取/预热推理、正文记忆采集、WorkBuddy 指令重写或拒绝过滤、发布/支付/赞助和整套主题替换。
- macOS SMAppService 登录启动的静默判定有新修复，本地还依赖旧 AppleEvent 检测；可按 macOS 使用需求接最终带 macOS 12 availability guard 的实现。本轮 Linux 环境不能证明原生启动效果。

## 推荐实施顺序与验证边界

1. 独立升级/验收 v8.0.53，另批接逐 key 连接池入口。
2. Pi 官方子代理统计、OpenCode `providers` 容器、零 token 请求数和 Qoder 新鲜缓存状态。
3. 全部隐藏 provider 门控、WorkBuddy/Cursor/Kimi/Grok 缓存、ZCode 跨区快照；同批补 WorkBuddy 短预算 effort 和赠额过期信息。
4. DSH 实体去重、Pi MCP 验证、Claude 原生保存锁；再做首次启动与 Sessions 聚合响应优化。
5. 凭据标签、DeepSeek 余额/状态、Kimi TOML 和 Hub 描述/envref；路由阶梯、WSL/ZCode/账号 pin 按实际使用单独安排。

六份 compare **共 1,156 条提交完整分页获取**，按模块筛选主题，读取重点提交 patch、aggregate patch 并直接对照本地代码。Core、Magpie、社区插件的 aggregate 文件清单都达到 GitHub 300 项上限，关键模块改用单提交文件清单补读；没有逐文件全量审计全部上游变更。

Node 24.22.0 下完成五组临时合成检查：Qoder 1 秒新缓存被标 stale；OpenCode `providers`-only 导入失败；Pi 主 7 / 子 46 实际只记 7；0 tokens / 3 requests 总览被过滤；DSH 两条链接路径指向同一实体仍列为两项。Pi fixture 连续解析两次确认第二轮没有补计。未读写真实账号配置、未登录/查询真实余额/发推理、未安装运行 v8.0.53、未部署 edge。

临时原始 compare/commit、检查脚本和 `local-checks.json` 保存于 `/tmp/aitool-upstream-20261103-v1u3c548/`，可能被系统清理。业务代码未改，所以本轮没有运行全量业务测试；各候选仍需实施后的定向回归、必要全量检查及平台/供应商实测。
