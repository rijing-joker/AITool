# 2026-12-19 五上游融合实施记录

来源与固定上游快照见另一台机器的评估（TokenTracker v1.5.62、cc-switch v4.0.58、EasyCLIProxyAPI v0.3.153、CLIProxyAPI v8.1.31、Magpie v0.1.6759，本地对照基线 `d257bf502`）。本记录按 `dev` 上的提交顺序汇总落地内容、验收证据和仍未覆盖的范围。

## 进度

| 工作项 | 状态 | 证据或剩余工作 |
| --- | --- | --- |
| 本机 Auto Mode 分类器用量 | 完成，`4cd9dd5b1` | 本地 OTLP Trace 端点 + 同步接入，rebase 到 `origin/dev` 后与干净基线失败集合一致 |
| v0→v8 管理 API 迁移 + Vertex 导入修复 | 完成，`31100c697` | `/v8/management/config`、`/v8/management/credentials*`、`/v8/management/oauth/import?provider=vertex`；新测试在旧代码失败、新代码通过 |
| Command Code 会话头（2026-12-23 截止） | 完成，`da412a3cc` | 核心规则 `$CPA-SESSION-ID` 按核心版本 ≥ 8.1.8 注入；固定任务隔离核心每任务静态 ID；直连健康探测带新 ID；`session_id_required` 显示为明确原因；真实 8.1.18/8.1.31 核心实测 |
| Gemini Flash 介绍价到期 + 定价补齐 + matcher | 完成，`65c83bbf1` | `after_valid_until` 切标准价 $1.50/$7.50/$0.15；新增 16 个 exact、14 条 fuzzy；五份 edge 保持一致 |
| provider-config 7 项修复 | 完成，`d22875772` | Codex notify 注释、OpenCode `mcp.timeout`、火山引擎套餐探测、Codex `sqlite/`、模型列表过滤、Claude 空 env 重试、Claude 保留命令名 |
| dashboard / 本地 API 3 项修复 | 完成，`90c502444` | 隐私遮罩最长优先、Antigravity `MODEL_*` 枚举归属、本地 API Host 校验 |
| Command Code 额度 2 项修复 | 完成，`27b08a5d0` | 积分/美元池分离、Go/GOAT/Pro 按额度池；控制面 `/v1` 优先、仅 404 回退 `/alpha` |
| google-ultra 类型识别 | 完成，`e1ae33ba1` | Providers 页标签 "Google AI Ultra"、图标、provider key 归一化 |
| 代理运行时 6 项修复 | 完成，`b9828b5dc` | 启动失败原因脱敏、ACP `call_mcp_tool`、managed-upstream priority/weight、MCP 检查握手、GPT-6.x 272K 长上下文计价、WorkBuddy 5.13 auth 目录 |
| 核心 8.1.31 隔离验收与 pin | 完成，`d05e47d14` | 官方 8.1.31 二进制 sha256 校验；协议/WS/会话规则验收通过；三个可选插件按 8.1.31 SDK 重新编译 |
| 未纳入本轮的评估补充项 | 待办 | 设置页逐字段保存（不整份重写 `config.yaml`）、Antigravity `tos_violation` 申诉链接展示、Copilot OAuth 别名通道；第四节新功能按需另排 |

## Command Code 会话头

官方 Provider API 从 2026-12-23 00:00 UTC 起要求 GOAT/Pro/Max 的 `/v1/chat/completions`、`/v1/responses`、`/v1/messages` 请求携带 `CommandCode-Session-Id`，缺失返回 `400 session_id_required`（不计费）。`src/lib/commandcode-session.js` 统一处理三条路径：

- **经核心转发**时，启动对账读取当前响应的 `X-CPA-VERSION`，仪表盘在需要补规则的写入前重新探测。仅当应答核心版本 ≥ 8.1.8 时才给 `api.commandcode.ai` 补充 `CommandCode-Session-Id: $CPA-SESSION-ID`。OpenAI 兼容组使用组级请求头。Claude 和 Codex 的 key 省略 `headers` 或设为 `null` 时继续继承组配置，显式提供映射的 key 在自己的映射里补规则。保留用户填写的会话 ID。
- **固定任务**在隔离配置中保留目标 key 实际生效的其他请求头，同一任务的所有调用共用一个静态 UUID。
- **直连健康探测**会把核心占位符换成本次探测的新 UUID，保留用户填写的固定 ID，并识别 400 `session_id_required`。

失败原因展示：固定任务调用错误 `FIXED_TASK_SESSION_ID_REQUIRED` 在面板显示为专属文案；Requests 详情在失败信息含 `session_id_required` 时附加升级提示。新增文案已同步 `copy.csv`、`zh`、`zh-TW`。

验收：

- `test/commandcode-session.test.js` 13 项通过（URL 识别、ID 校验、规则注入位置、版本 gating、对账 ETag、隔离配置静态 ID、错误识别、健康探测、管理接口保存注入与旧核心跳过）。
- 相关回归 65 项通过（固定任务、健康流、管理路由、配置并发）。
- 真实核心端到端（`/tmp/aitool-test-scripts/verify-session-rule.cjs`）：8.1.18 与 8.1.31 官方二进制上，`X-Session-ID` / `X-Claude-Code-Session-Id` / `session-id` / `prompt_cache_key` / 无信号推导均被展开为 `CommandCode-Session-Id` 并被模拟上游接受；未配规则的 codex 组得到 400 `session_id_required`。
- 仪表盘 `fixed-task-panel.test.jsx`、`requests-tab.test.jsx` 共 50 项通过。

## 定价与 matcher

- 本地和五份云端匹配器先识别 `cline-free/`、`cline-pass/`，保留 Cline 上报的正数费用。带提供商前缀或连字符版本号的 Flash 按事件日期换价，GLM 5.4 与 5.3 FlashX 的连字符写法使用相应型号的费率。
- Gemini 3.6/3.7/3.8 Flash 的 `valid_until`（2026-12-31T23:59:59.999Z）之后通过 `after_valid_until` 切到官方标准价 $1.50/$7.50/$0.15（AI Studio 与 Google Cloud Model Garden 页面核实）；其余三个 dated 条目（Carbon、Argon）原本已有后继价。
- 移植 TokenTracker 的 matcher 规则：Mythos 族点号归一化、`-fast` 作为独立 SKU、`qwen4-max` 正向约束、`-latest`/`-preview` 不套价、`mythos-5` 紧边界模糊匹配；另补 Flash 点号形式与 Neon/Helium 解析。
- 新增 16 个 exact（Mythos 5/5.1/5.2 及 fast、Gemini 4 Neon、Gemini Helium、MiniMax M4/M4-Highspeed/M3.1-Flash、GLM 5.4、GLM 5.3 FlashX/flashx-legal、grok-4.7-latest）与 14 条 fuzzy；curated `exact` 149→165、`fuzzy` 61→75。五份 edge 块保持逐字节一致。
- 跳过：4 个 `anthropic/` 重复键、9 个依赖本 fork 未支持的 GPT 长上下文/ultrafast 字段的条目、`qwen4-max-preview`、2 条已由 Gemini 4 dated 块覆盖的 argon 规则。
- 验收：`test/pricing-upstream-20261219.test.js`、`test/upstream-20261108-pricing.test.js`（过期后改为断言标准价 9 美元）、`test/edge-pricing-parity.test.js`、`test/pricing.test.js` 共 115 项通过。`CLAUDE.md` 记录 `valid_until`/`after_valid_until` 机制。
- 待办：五份 edge 函数需要部署后生效；MiniMax `cache_write` 沿用上游约定，官方页无 cache-creation 列。

## provider-config 修复（7 项）

- `codex-config.js`：扫描多行 TOML `notify` 数组时把 `#` 视为行注释，注释中的撇号不再使读取返回 null。
- `provider-switch/mcp.js` 保留 OpenCode 的 `mcp.timeout` 设置。同名服务写入 `mcp.servers.timeout`，必要时创建服务映射。若旧版服务已占用 `mcp.servers`，预览和提交均报告冲突。
- `provider-switch/plan-quota.js`：火山引擎按 base URL 路径决定套餐动作（`/api/plan` → `GetAFPUsage`，`/api/coding` → `GetCodingPlanUsage`），其他路径保留两步探测。
- `sessions.js`：Codex 状态库候选目录加入 `<codex home>/sqlite`，仍受根路径钳制。
- `model-discovery.js` + `provider-switch/api.js`：`supported_endpoint_types` 主类型为图片/视频/嵌入/重排时过滤该模型；字段缺失保持原行为。
- `claude-env-retraction.js` 在清理失败后按 2s/10s/60s/300s 重试。重试沿用首次提交时的文件版本、提供商和写入回执，外部保存即使字节相同也会取消清理。
- `command-adapters.js`：仅 Claude 目标拒绝保留命令名 `ship`/`ship-local`/`steward`/`computer-use`，历史已写文件仍可删除。
- 验收：新增回归 `test/upstream-fixes-20261219-provider-config.test.js` 3 项通过；相关测试文件共 202 项中 60 项失败全部为既有环境失败（`NODE_TLS_REJECT_UNAUTHORIZED=0`、符号链接 TMPDIR、`ps`/沙箱 EPERM），与基线一致。新增的 OpenCode 保留键测试用 `fs.realpathSync` 规避 macOS 符号链接 TMPDIR 误报。

## dashboard 与本地 API 修复（3 项）

- `privacy-mask.ts`：所有身份变体合并为一次最长优先匹配，短身份不再破坏长身份，使用 replacer 保留字面 `$`。
- `antigravity-native.js` 为会话、计时和同步队列提供统一的模型归属规则。当数据库或 JSONL 只有内部 `MODEL_*` 枚举时，取该步骤之前最近一次选择的模型。选择已清空时归入 `antigravity-unknown`。解析器修订号 5 通过已有逐文件用量记录修正旧模型桶。
- `local-api.js`：默认回环绑定下要求 Host 头为回环名（`localhost`、`127.0.0.0/8`、`::1`）；非回环 `AITOOL_BIND_HOST` 或缺少 Host 的非浏览器调用放行。
- 验收：`local-api-security` 与 `session-analytics-antigravity` 共 44 项通过；全部 13 个 `local-api-*.test.js` 141 项通过；仪表盘 `privacy-mask.test.ts` + `proxy-privacy.test.jsx` 20 项通过；`tsc` 0 错误。

## Command Code 额度修复（2 项）

- 月度池按 Magpie 套餐表：Go（10）/GOAT（70）/Pro（30、`individual-pro-v1` 80）使用 value 积分池，只由月额度与剩余月积分计算；Max（150）/Ultra（300）/Teams Pro（40）为美元池（月额度 + purchased + free）；Provider 与未知套餐不生成月度层，月积分不混入美元余额。5h/周窗口不变；usage summary 失败不再丢弃月度层。
- 控制面路由 `/v1/whoami`、`/v1/billing/credits|subscriptions`、`/v1/usage/summary` 优先，仅 404 回退 `/alpha`；401/403 保持 `AUTH_EXPIRED`。实时无鉴权探测 `/v1/whoami?limits=1` 与 `/alpha/whoami?limits=1` 均返回 401（两者都存在，按上游迁移规则以 `/v1` 为主）。
- 验收：相关 8 个测试文件 379 项中 378 通过、1 项既有 Windows-only 跳过。
- 备注：仪表盘额度行在积分套餐下把 `credits.monthly` 记为 0 以避免美元合计混入积分，月度层百分比正确；上游完整的 “N / M credits / + $extra” 展示文案未改。

## 代理运行时修复（6 项）

- `manager.js`：核心启动退出时读取日志末尾 32 KiB，提取最新 `failed to load config/parse config` 诊断并脱敏（Bearer/Basic、password/secret/token/key 字段、常见密钥前缀、32+ 长串），截断 1200 字符后附在错误中；恢复预算与手动生命周期取消未改。
- `acp/rpc.js`：识别 Antigravity 懒加载的 `call_mcp_tool`（`api_client` 服务器 + 已声明工具名），同时保留 `Run ` 前缀剥离后的既有标签匹配。
- `managed-upstream.js`：`priority`/`weight` 视为用户可调字段，在归属校验时忽略并保留到后续同步；其他字段外部改动仍失败关闭。
- `mcp-check.js`：initialize 被拒且服务端点名旧版本时按所问版本重试一次；失败后做有界 `server/discover` 探测，支持 2026-07-28 无状态握手与 `_meta`；仍只发送握手与 `tools/list`，不发 `tools/call`。
- `request-cost.js`：Codex GPT-6 八族（6.3-astra、6.2-astra/sol、6.1-sol/terra、6-astra/sol/luna）在无显式 contextTiers 且输入（含 cache）>272K 时按 input/cache 2×、output 1.5× 计费，`contextThreshold: 272000`；GPT-5.4/5.5 的 `context-unpriced` 保留。
- `workbuddy.js`：WorkBuddy 5.13 新 auth 目录（`~/.workbuddy/auth`、`~/.workbuddy-ai/auth` 及环境覆盖）在存在 `.info`/`.logged-out`/`.migrated` 标记时优先，否则回退旧目录；本机无真实 5.13 安装，仅以合成 fixture 验证。
- 验收：5 个直接测试文件 58 项通过；覆盖集合 149 项中 144 通过、2 跳过、3 项 `proxy-manager-stop` 失败为沙箱 `spawn EPERM`（基线同样失败）。

## google-ultra 类型识别

`dashboard/src/lib/easy-auth.ts` 将 `google-ultra`（及 `google_ultra`/`googleultra` 拼写）归一化为 `google-ultra`，显示名 "Google AI Ultra"；`auth-files-tab.jsx` 的凭据图标表补充该类型。新增 `easy-auth.test.ts` 2 项通过，`tsc` 0 错误。未改动别名通道列表。

## 核心 8.1.31 验收与 pin

- 官方 `CLIProxyAPI_8.1.31_darwin_aarch64.tar.gz`（27,828,109 字节，sha256 `e0e4f3a13b8d13306547d9b43e434f6c914695349eb3016261c89a164661c792`，与 GitHub release digest 一致）下载到 `/tmp/aitool-core-verify-8.1.31` 隔离目录，未替换本机已安装核心。
- 管理路由对比 8.1.18：v8 路由 47→48（新增 `/plugin-routes/:id/*subpath`），无删除；`config_v8.go` 新增 `config.yaml?raw=true` 原始读取；auth 字段处理重构未改变本地使用的接口形状。
- 隔离验收（真实 8.1.31 二进制）：`scripts/acceptance/proxy-core-protocols.cjs` 22 次上游调用/22 条 usage 记录全部通过；`scripts/acceptance/proxy-core-websocket.cjs` 6 次调用（含取消、重试）通过；`verify-session-rule.cjs` 显示管理响应 `X-CPA-VERSION: 8.1.31`，会话规则展开与 `session_id_required` 拒绝均符合预期。
- 可选插件：在临时副本中将 `go.mod` 指向 `v8.1.31`，Go 1.26.10 下 `acp-responses`、`semantic-router`、`weekly-reset-priority` 全部编译成功，`semantic-router` 自带测试通过；随后更新仓库内三个插件的 `go.mod`/`go.sum` 与 manifest 版本（`minimum_kernel`/`validated_kernel`/`core_version`/`sdk_version` 至 8.1.31）。
- `core-version.txt` 更新为 `8.1.31`；`README.md`、`README.zh-CN.md`、`docs/running.md`、`docs/antigravity-acp.md`、`CLAUDE.md` 同步。`scripts/acceptance/antigravity-acp-core.cjs` 仍校验 8.1.18 Linux 二进制的 sha256，未随本轮改动。
- 已安装核心不会因 pin 变更自动替换，需要 `proxy install` 才会升级。

## 最终验证

- Node 全量测试（主 checkout，`node --test --test-timeout=180000 --test-reporter=tap test/*.test.js`，日志 `/tmp/aitool-final-full.log`）：5,362 项，5,089 通过、225 失败、18 取消、30 跳过。对照基线 `/tmp/aitool-main-baseline/base.log`（5,284 项，5,024 通过、212 失败、18 取消、30 跳过）：新增 78 项测试；失败集合新增 14 个顶层用例、消失 1 个。逐项归类：
  - 3 项 `upstream-20261118-claude-retraction.test.js` 新增重试测试因 40ms TTL 与初始定时器竞争失败，已在 `54f4873c8` 把 `stopTimer` 移到缩短 timings 之前并放宽 pending-retry 的延迟，文件 25/25 连续两次通过。
  - 5 项 `proxy-manager-stop.test.js` 为沙箱 `spawn EPERM`，1 项 `easy-upstream-management-20261105.test.js` TLS 用例为本环境 `NODE_TLS_REJECT_UNAUTHORIZED=0`，在基线 worktree 同一环境复跑同样失败。
  - 2 项 `usage-limits-reset-bank.test.js`、1 项 `session-search.test.js` 单独运行通过（全量并发下的计时抖动）。
  - 1 项 `cline-parser.test.js` 依赖 fd 号未被复用（关闭后该 fd 号被进程内 socket 占用）；相关源码与基线一致，加 `--require` 预载后通过，属既有环境敏感用例。
- 仪表盘全量（`npx vitest run`，日志 `/tmp/aitool-final-dashboard.log`）：1,378 项，1,377 通过；唯一失败 `cli-sessions-page.test.jsx` 的 lazy Codex patch 用例在 `TMPDIR=/private/tmp` 下通过，属 macOS 符号链接临时目录的既有环境问题。
- 校验器：`validate:copy`（4,570 条、3,365 个键使用）、`validate:locale`（zh/zh-TW 100%）、`validate:ui-hardcode`、`validate:guardrails`、`validate:versions` 全部通过；仪表盘 `tsc --noEmit` 0 错误。
- 真实核心：8.1.31 官方二进制通过协议/WS/会话规则三项隔离验收（见上一节）；本机已安装的核心仍是旧版本，未自动替换。
- 遗留：五份 edge 函数待部署；`scripts/acceptance/antigravity-acp-core.cjs` 仍固定 8.1.18 Linux 二进制；WorkBuddy 5.13 仅合成 fixture 验证；评估报告补充的三项（设置页逐字段保存、TOS 申诉链接、Copilot 别名通道）与第四节新功能未纳入本轮。
