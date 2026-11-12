# 五上游增量评估 — 2026-11-12

**建议先补 Codex 新版分叉归属、云登录刷新竞争、新模型定价和 agy 1.5 兼容，再验证核心 8.0.67；新增功能优先考虑 Copilot 原生 BYOK、Kimi 加油包、阿里云 Token Plan 额度及 MCP 多账号。** Pi 会话浏览、TPS 两种口径、健康检查模型排除和隐藏窗口停轮询已有基础能力，不能重复列为新增。

当前未提交的会话修复已先提交为 **`9498f8d`**：OMP 附属文件参与删除确认、共享 SQLite/OpenClaw 存储的批量删除事务，以及 Pi 格式图片兼容。提交前 Node **24.22.0** 执行 `npm test`：**4,883 通过、12 条件跳过、0 失败/取消**，共 4,895 项。`.impeccable/` 的 425 个本地评审产物约 44 MB，保留在工作区，未混入代码提交。

本报告是增量评估，没有实施下列候选、替换已安装核心、修改真实账号、推送或发布。对照 AiTool `9498f8d`、[11 月 8 日融合及后续审查修正](upstream-integration-2026-11-08.md)和 [CLI Sessions 的 bd487e8 对照实现](cli-sessions-parity-2026-11-10.md)。

## 固定快照与范围

北京时间 **2026-11-12 23:45** 固定 GitHub 主线及最新正式版。完整分页取得 **1,181 条**增量提交，包括合并、发布、文档及撤回；重点读取 **87 份 commit detail/patch** 和 **17 份固定 HEAD 源码**。

| 上游 | 11 月 8 日比较起点 | 本次主线 SHA | 当时最新正式版 / tag SHA | 增量 / 正式版之后 |
| --- | --- | --- | --- | --- |
| [TokenTracker](https://github.com/xiufengsun/TokenTracker) | `68c22580e0a62152cc7cfa2c476e36bf216904dc` | `a2483443ee2f1fe8d77955edccc96b21c8ac62ec` | [v1.5.18](https://github.com/xiufengsun/TokenTracker/releases/tag/v1.5.18) / `a9e5a0cb4cc0ccec1dfac3a5ef11a4cface657f7` | 12 / 1 |
| [cc-switch](https://github.com/farion1231/cc-switch) | `b184a88c99428571d718d10d1a1403e9502cd28b` | `3c76d3bda670297dd8c27d7d9be9b18a4c9143f5` | [v4.0.30](https://github.com/farion1231/cc-switch/releases/tag/v4.0.30) / `3a0b86a26649f61d86dfbc3878d73220199f70b2` | 103 / 33 |
| [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI) | `c199047193fe550fed15059c4401da186ee13598` | `97a7d9b76b2462a15076ebaab1719b996885af5d` | [v0.3.98](https://github.com/router-for-me/EasyCLIProxyAPI/releases/tag/v0.3.98) / 同主线 | 63 / 0 |
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | `91e0dee827abf476f9f86246f68c500a112f7155` | `9a8ca1b577ef8573c5ccf108450b93ed57716cc4` | [v8.0.67](https://github.com/router-for-me/CLIProxyAPI/releases/tag/v8.0.67) / `8bba7a77c6bcbfd993516d26606bfecaa4ff49d0` | 80 / 8 |
| [Magpie](https://github.com/yetone/magpie) | `c66cdbea974a7ace0d6b1ea5a2854289ae8a0dbd` | `a5e5f539ad4868636d57c256e645a36ff441c8b7` | [v0.1.3924](https://github.com/yetone/magpie/releases/tag/v0.1.3924) / `8cacbaa7d48393593c3c276af37c42313b36cf20` | 923 / 1 |

cc-switch 已有 v4.0.31 的版本和发布文档提交，但上述查询时最新正式 release 仍为 v4.0.30。因此下文的新版 ordinal fork、WorkBuddy 原生账号、Codex 临时聊天分组和 Skill 重同步快捷入口均标为**主线候选**。CLIProxyAPI 的 8 条主线增量也不算 v8.0.67 已发布内容。

cc-switch 的比较起点沿用总体融合基线；其中 `bd487e8` 及此前会话能力已通过独立移植进入 AiTool，本轮按实际源码扣除。Magpie 本轮以基座项目为范围，没有把社区插件的新版本号视为已移植到 AiTool 的能力。

## 第一批：已确认的差距

以下探针全部使用临时目录、合成日志和 mock 网络，不代表用户的真实数据已发生同样的问题。

### 1. Codex 0.167 ordinal fork 不再一直等待父日志

来源：cc-switch **主线** [`457f898c771c`](https://github.com/farion1231/cc-switch/commit/457f898c771c)。优先级高，工作量中。

新版 resume/fork 可以仅保存子线程自己的记录：根记录的 `ordinal` 等于 `payload.forked_from_ordinal_exclusive`，并用 `forked_from_id` 指明父线程。父线程已结束时，它的日志不会再推进到子线程创建时间。

本地 `codex-fork-replay.js` 没有识别这一边界，仍要求父日志达到 fork 时间。隔离样例父线程 120 Token、子线程新增 15，正确总量 **135**；当前第一轮只计 **120**，第二轮零新增，子游标一直不提交，resolver 返回 `CODEX_FORK_DEFERRED`。

应在现有归属链增加窄范围验证：ordinal 边界一致、明确单一父身份、完整物理记录、每个计费事件有精确 last usage，且都在 fork 时间之后。正常 replay、缺失父数据、复制历史及歧义记录继续走原有保守路径。同步账本、会话 analytics 和 transcript usage 共用该判定，保留 paginated/compressed siblings、模型/缓存/Fast/Ultra Fast 归属；不能直接拿上游 Rust 账本替换本地迁移。

### 2. 页面和后台共享云登录 refresh rotation

来源：TokenTracker [`ba0114b36f3e`](https://github.com/xiufengsun/TokenTracker/commit/ba0114b36f3e)。使用云登录时优先级高，工作量中。

当前后台调用 `cloud-account.js:mintAccessToken()` 有 single-flight，但 `local-api.js` 的页面 `/api/auth/refresh` 直接发另一份请求。隔离并发样例同一旧 refresh token 发出 **2 次**请求，后台成功、页面收到 **401**；目标是共享 **1 次**刷新。

可移植上游完整修正，把页面刷新纳入相同缓存/并发链，复用有效 access token，必要时只对刚持久化的新 grant 重试一次。同时保留 backend/session generation、登出/换实例撤销、401 与 429/503 区分、CSRF 配对、返回 `user` 和 access token 来源归属。本地已有云任务撤销和凭据失效逻辑，接入时不能破坏它们。

只修改本地客户端与代理逻辑，不需要部署或修改 upstream 拥有的 InsForge 服务；云同步继续默认关闭。

### 3. Fable 5.2、Argon 后端别名与 Gemini 4 Carbon 定价

来源：TokenTracker [`31929b8fbd65`](https://github.com/xiufengsun/TokenTracker/commit/31929b8fbd65)、[`6a0a1a76b258`](https://github.com/xiufengsun/TokenTracker/commit/6a0a1a76b258)，cc-switch [`210103c6c479`](https://github.com/farion1231/cc-switch/commit/210103c6c479)。优先级高，工作量小到中。

当前随仓库提供的 pricing 数据和真实 lookup 对 `claude-fable-5-2`、点号写法、fast 写法及 OpenRouter dated id 均返回 **零价**。`gemini-4-argon-b`、`-trial`、`gemini-4.argon-b` 与 `gemini-4-carbon` 也返回零；现有 Cursor `gemini-4-argon` 对照正确返回 **2/10/0.1**，说明不能把已有基础 SKU 误报为完全缺失。

固定上游给出的 Fable 5.2 标准价是每百万 input/output **$8/$40**、cache read **$0.20**、5m write **$10**；Fast 为 **$16/$80**，缓存价按其发布说明中的倍率推导。这是独立于 Fable 5 的 SKU，cache read 也不是常见的 0.1×。保留版本边界，不能让 `fable-5-20`、旧日期和浮动 `claude-fable-latest` 继承 5.2。

Carbon 的上游条目按 **2026-11-30** 前 introductory **2/10/0.1**、之后 **4/20/0.2** 说明；当前 Argon 的 note 也标有同一到期日。引入时必须核对官方价格、事件日期及到期策略，不能只复制静态数字和 note。本轮核对的是固定提交及其附的官方来源，未独立请求官方价格页。

修改 `pricing/curated-overrides.json`、matcher 和五份 edge 的一致块；Proxy/CLI Sessions 的 models.dev 定价仍单独核对。`computeRowCost` 已支持 1h cache-write 子集，保留既有 token 语义与历史价格边界。个人 fork 不部署上游 edge 服务。

### 4. agy 1.5 原生登录及额度读取兼容

来源：cc-switch [`1a98613e7b30`](https://github.com/farion1231/cc-switch/commit/1a98613e7b30)、[`76e19b47cfb8`](https://github.com/farion1231/cc-switch/commit/76e19b47cfb8)、[`abf50589ed0f`](https://github.com/farion1231/cc-switch/commit/abf50589ed0f)。使用 agy 时优先级高，工作量中。

- **账号识别**：agy 1.5 的钥匙串记录可以只有 `id_token_email`，不再带 `id_token`。已有账号对应的 mock 新格式得到 `identity:null`、`currentAccountId:null`，切换被阻止且没有原生写入。应兼容已收录身份与删除标记，不能依赖邮件前缀或把一次 status read 变成自动登录/认领操作。
- **额度请求**：当前 `agy-accounts.js` 向 `cloudcode-pa` 发 `retrieveUserQuotaSummary`，body 为 `{}`。上游改用 agy 自己的 **daily-cloudcode-pa**，先 `loadCodeAssist` 取得 `cloudaicompanionProject` 和资格，再带 `project` 查额度；缺 project 的免费号可能被误判为无许可。
- **套餐与错误**：区分 Ultra **5x/20x**，并显示 `UNSUPPORTED_LOCATION` 等资格原因。不要因同一名字或一个独立周池耗尽而覆盖别的套餐/模型池。

普通 Gemini CLI、Antigravity IDE 和 agy 账号 API 的 host/协议不能统一替换。保留现有“额度查询/保存账号删除不切换 live login”、私有权限和 refresh 保护；本地官方切号仍限 macOS。上述行为探针通过 mock 完成，未运行真实钥匙串。

### 5. Antigravity Insiders 补入 analytics 扫描

来源：TokenTracker [`775d525f62ce`](https://github.com/xiufengsun/TokenTracker/commit/775d525f62ce)。使用 Insiders 时优先级高，工作量小到中。

本地 transcript roots 已有 `.gemini/antigravity-insiders`，但 `rollout.resolveAntigravityBrainDirs()` 的统计根只含 stable、IDE、CLI 三个目录。探针确认这两个入口不一致。因此“能在 CLI Sessions 看见”不等于“已进入 Tokens 统计”。

把 Insiders brain 根接入现有扫描和 status，覆盖选定原生目录、WSL、stable/Insiders 同 UUID、JSONL/SQLite metadata、缺失/部分扫描与已有贡献账本。保留本地 v2 cursor 和保守历史纠正，连续两轮 sync 不重复计量；不承诺解密未知数据库正文。

### 6. 先隔离验证外部核心 8.0.67，再更新新安装 pin

当前 `core-version.txt` 是 **8.0.60**；它不代表用户实际安装版本。建议基线候选为正式 **v8.0.67**，核心保持外部独立二进制。优先级高，联调工作量中到大。

该正式范围主要收益：

| 更新 | 对 AiTool 的价值 |
| --- | --- |
| Codex SIWC rotation、renewal window、持久 receipts 与 macOS maintenance wake 延后 | 减少 refresh grant 被重复消费或过早续期；保留 auth 目录 `.codex-refresh/` 完整私有恢复 journal。参考 [`80ee739f33c4`](https://github.com/router-for-me/CLIProxyAPI/commit/80ee739f33c4)。 |
| 兼容 Responses 的本地 compaction、孤立 tool output 清理、Gemini thoughtSignature replay | 改善多协议长会话和工具兼容。参考 [`61f1ad5e3e22`](https://github.com/router-for-me/CLIProxyAPI/commit/61f1ad5e3e22)、[`05e668cf2d3c`](https://github.com/router-for-me/CLIProxyAPI/commit/05e668cf2d3c)、[`cc95661ce438`](https://github.com/router-for-me/CLIProxyAPI/commit/cc95661ce438)。 |
| sticky session 的 weighted routing 补偿、等价模型 cooldown、auth-dir runtime watch 更新 | 更稳定的账号分配和恢复。参考 [`d20451504f47`](https://github.com/router-for-me/CLIProxyAPI/commit/d20451504f47)、[`098af7d54309`](https://github.com/router-for-me/CLIProxyAPI/commit/098af7d54309)、[`628e54abf3bf`](https://github.com/router-for-me/CLIProxyAPI/commit/628e54abf3bf)。 |
| request-scoped `fail.code`、XAI 空/截断流分类、plugin modality counters | 补充可解释的错误过滤和数值详情；模态计数仍是 informational subsets。参考 [`18883a57b4b1`](https://github.com/router-for-me/CLIProxyAPI/commit/18883a57b4b1)、[`949b43b330f9`](https://github.com/router-for-me/CLIProxyAPI/commit/949b43b330f9)、[`0074897481fe`](https://github.com/router-for-me/CLIProxyAPI/commit/0074897481fe)。 |
| Claude serving model/fallback boundary 传播，server-side fallback 改为 opt-in | 展示实际 serving model，按显式设置启用回退。参考 [`fa11a573b252`](https://github.com/router-for-me/CLIProxyAPI/commit/fa11a573b252)。 |

管理层还有两个可确认的适配点：新的 `routing.session-affinity-rebind-on: never` 被本地枚举拒绝；`upstream.claude.server-side-fallback` 尚未进入 typed fields。应在已验证核心版本下添加显式选择，继续使用 canonical v8 字段、ETag 和 sparse write。`fail.code` 目前可以留在 raw `fail` 对象中，但尚无统一的展示/过滤字段，不应误称整个信息被 normalization 丢弃。

**需要更新既有 smoke 契约**：[`2c5b01f43948`](https://github.com/router-for-me/CLIProxyAPI/commit/2c5b01f43948) 撤回默认 Claude post-stream draining/连接复用；默认 OAuth/unpooled transport 关闭 idle reuse，显式连接池保持 opt-in。不能用 11 月 8 日的“默认复用连接”验收原封不动证明新版通过。

两个可选插件的 SDK/ABI、四协议 JSON/SSE、compaction、工具往返、取消、ETag、RESP 重连和账本连续性需实际验证。本轮只审查源码，没有下载或运行 8.0.67 二进制。

正式版后的 [`1f5bf2a569c3`](https://github.com/router-for-me/CLIProxyAPI/commit/1f5bf2a569c3) 补 pre-send refresh claim 释放，[`a9e3ddcf02e3`](https://github.com/router-for-me/CLIProxyAPI/commit/a9e3ddcf02e3) 补 Devin 空完成/取消回退；可在后续正式版复核。新的 `/v1/tunnel` 属于另一个远程多租户传输能力，不纳入本地核心升级的验收目标。

### 7. DSH 首字耗时和速度指标

来源：TokenTracker [`0397a2cd97f4`](https://github.com/xiufengsun/TokenTracker/commit/0397a2cd97f4) 与后续修正 [`47dd7775caab`](https://github.com/xiufengsun/TokenTracker/commit/47dd7775caab)。优先级中，工作量小到中。

本地 DSH 已有 tokens/turns/retry 归属，但没有 performance collector。合成完整 step：输出 20 Token、时长 1 秒、首 token 200ms，当前 row 的 `performance` 为 **null**。可复用现有 session-performance 汇总和展示。

应同时带上 v1 failed `assistant/chunk`、v4 `assistant/attempt`、interrupted/aborted 过滤和 packed delta runs 的首 token 时间规则。失败请求的真实用量保留，只剔除不可靠速度样本；不把 backoff/tool execution 当生成时间。按本地 sidecar 版本迁移策略使旧缓存重建，不能直接套上游版本号。

### 8. Kimi Coding Plan 加油包

来源：Magpie [`aa3d11d5b79c`](https://github.com/yetone/magpie/commit/aa3d11d5b79c)。优先级中，工作量小到中。

本地 `kimi-usage.js` 统一解析官方账号、API-key 计划和 Limits，但忽略 `booster_wallet/boosterWallet`。合成月用量 99%、加油包剩余 **¥25** 的响应，目前只得到月额度，没有加油包余额。

可加独立 “Extra usage” 行，校验 `balance.type=BOOSTER`、金额单位和币种，缺失/空/GIFT wallet 不冒充可用金额。不把加油包当作第二份订阅 allowance；AiTool 当前没有该 Kimi 自动停用策略，因此只补查询/展示，不能宣称顺便修复了一个并不存在的本地 routing 行为。

## 第二批：适合融入的管理增量

| 候选与来源 | 当前差距、移植边界 | 优先级 / 工作量 |
| --- | --- | --- |
| **Copilot CLI 原生 BYOK providers.json** — cc-switch [`7b657e02a487`](https://github.com/farion1231/cc-switch/commit/7b657e02a487)、[`cf12f010060e`](https://github.com/farion1231/cc-switch/commit/cf12f010060e)、[`23c57e8d8982`](https://github.com/farion1231/cc-switch/commit/23c57e8d8982) | 当前 `proxy/copilot.js` 使用 AiTool 专属 `aitool-connection.json` 和 wrapper，Provider Switch 没有 Copilot 原生多卡投影。可新增 additive BYOK 卡，尊重 `COPILOT_HOME/COPILOT_PROVIDERS_CONFIG`，保留外部 provider/model、未知字段与顺序。整个 native document 验证、context/output/systemMessage 校验、`maxPromptTokens=window-output` 的缺省推导、显式值保留、读失败不覆盖需一并适配；旧 wrapper 可继续共存。 | **中高 / 中到大** |
| **WorkBuddy 原生官方账号、额度和积分到期** — cc-switch **主线** [`d0da1349f940`](https://github.com/farion1231/cc-switch/commit/d0da1349f940)、[`4587b5c0a7a0`](https://github.com/farion1231/cc-switch/commit/4587b5c0a7a0) | 本地已有 WorkBuddy 桌面代理连接和 CN/AI 订阅 adapter，不等于原生应用账号切换。可建立独立原生账号目标；额度通过运行中 WorkBuddy 的 WBIPC 双向 HMAC 通道，只查询当前身份，其他账号显示注明时间的缓存。到期取资源与周期结束的较早值，账单字符串按北京时间，细节失败保留总量。切换前的退出/原生恢复协议需专项。 | **常用时中高 / 大** |
| **阿里云 Token Plan 额度** — Magpie [`fc615339f0e1`](https://github.com/yetone/magpie/commit/fc615339f0e1) | 中国/国际两个 Token Plan host 在本地 quota detector 均为 `null`。用独立 AccessKey ID/Secret 做 ACS3 签名、获取短期 console token 后查询 5h/weekly/month；推理 `sk-sp-` 不能冒充控制台权限。按 region/AK 缓存，过期或 NotLogined 最多重建一次，credentials 私有本地保存；不得从 provider preset 推断用户已提供 AK/SK。 | **按需中高 / 中** |
| **额度搜索、恢复时间排序和分页** — Easy [`1eb0cb563fc2`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/1eb0cb563fc2) | 本地账户 overview 没有同等 search/recovery sort/20-per-page 控件。多账号时收益明显，可复用现有 quota 数据和隐私模式；未知百分比不显示假 0%，分页改变不触发额外全量账号查询。 | **中 / 小到中** |
| **Codex 订阅实际到期时间** — Easy [`c75bb2efc606`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/c75bb2efc606) | 可在明确查询所选账号额度时，附加 `/backend-api/subscriptions?account_id=…`，优先 live `active_until`，失败退回 credential metadata。严格沿用 authoritative auth index 和账号范围，不在普通 status read 自动扩充查询。 | **中 / 小到中** |
| **手动刷新模型目录并同步受管 Codex catalog** — Easy [`e9fc08bb5c2b`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/e9fc08bb5c2b)、[`1061026e217f`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/1061026e217f) | 本地已有认证后的 `/api/proxy/models/refresh`，可刷新两种 core model endpoint；Codex 也有目录导入。增量是统一按钮、部分失败反馈，以及用户明确请求后同步真正受管的 catalog。保持手工 row order/override、所选配置目录、冲突及 stale-client 提示；上游最终方案已移除 30s 自动覆盖，不复制早期后台方案。 | **中 / 小到中** |
| **MCP 一服务器多账号** — Magpie [`60fde6fb1a15`](https://github.com/yetone/magpie/commit/60fde6fb1a15) | 现有 Hub 调用方 key 限权与远程服务器账号是不同概念。可先做多个命名 headers/envref 账号及一次选择，切换投影遵守 revisions/receipts，并使 Hub 连接按当前账号失效；完整远程 OAuth 多账号另分阶段。导入/备份/同步不能顺带携带所有账号秘密。 | **中 / 中到大** |
| **共享环境变量管理** — Magpie [`e174b551507f`](https://github.com/yetone/magpie/commit/e174b551507f) | 新增独立 SSOT：Claude `settings.json.env`、Codex `[shell_environment_policy.set]`，按 app 开关、拥有记录和冲突恢复投影。本地 provider-owned env 继续独立；不能统一覆盖 relay/auth 字段。显式 secrets/envref、导出脱敏及未支持 dotted TOML 的拒绝边界一起设计。 | **按需中 / 中** |
| **本地新建 Skill、重同步快捷入口与读列表减负** — Magpie [`12cd456f2c1d`](https://github.com/yetone/magpie/commit/12cd456f2c1d)，cc-switch **主线** [`18f856159b1d`](https://github.com/farion1231/cc-switch/commit/18f856159b1d)，cc-switch [`d4647fbbf5d6`](https://github.com/farion1231/cc-switch/commit/d4647fbbf5d6) | 新建属于用户自己编写的本地 SSOT skill，复用当前 install-name/path/registry 校验。重同步沿用已有 handover/receipts 与统一 in-flight 状态。当前 `listInstalledSkills()` 还扫描 target/runtime 目录并清理 trash；可将重活移到明确刷新/worker，列表取带 revision 的缓存。但当前没有“每次列表重新全 hash”的同样代码，不应照搬上游缺陷描述。 | **中 / 小到中** |
| **Codex Desktop 临时聊天合并分组** — cc-switch **主线** [`c1bf062d21e8`](https://github.com/farion1231/cc-switch/commit/c1bf062d21e8) | `<Documents>/Codex/<date>/<slug>` 当前容易变成许多单会话项目。只在显示分组时归到“Codex chats”，保留真实 cwd、session identity、launch/delete roots；额外子目录和真实项目仍独立。 | **中 / 小** |

## 需要独立评估，不能直接套用

- **Codex 内置 openai 路由及共享 history bucket**：cc-switch [`905c91485ea6`](https://github.com/farion1231/cc-switch/commit/905c91485ea6) 针对 0.167 的 read-only thread，用本机代理替换上游 key 并去除 ChatGPT identity headers；commit 明确写着 **Direct mode is unchanged**。AiTool 当前 Provider Switch 是直接配置投影、第三方登录 stash 和 `custom.experimental_bearer_token`，不能把它无条件改为 built-in openai。可以先做 native 复现、切号提示和可选受管代理路由，任何原生 history/SQLite 迁移单独设计。会话浏览器已合并显示，不等于 native Codex thread 可跨 provider 写入。
- **Codex WSL catalog 指针**：[`5c46226900a4`](https://github.com/farion1231/cc-switch/commit/5c46226900a4) 对 Desktop `runCodexInWindowsSubsystemForLinux=true` 保留 bare filename。AiTool 已处理所选目录绝对路径和 UNC fallback；需在 Windows→WSL native 客户端的实际文件系统中复核，不能全面撤销前次绝对路径修复。
- **代理与本机原生日志双计量**：Magpie [`4b1f3eca4a6b`](https://github.com/yetone/magpie/commit/4b1f3eca4a6b)、[`ffc1d64e5e50`](https://github.com/yetone/magpie/commit/ffc1d64e5e50) 提供 ZCode session id 和 gateway alias 的相关样例。本轮没有复现 AiTool 双计量，也不能照搬 Magpie 的 alias 判定。建议专项检查 AiTool 的 actual request/response/source 身份与 native contribution ledger，只在可证明已有代理归属时消除重复，缺失代理历史不能造成漏计；原生 IDs 不进入云正文或 telemetry。
- **Magpie 增量 usage feed**：[`477bbb7a1513`](https://github.com/yetone/magpie/commit/477bbb7a1513) 的稳定 id、seq、corrections/tombstones、cursor reset/expiry 有参考价值。适合以后显式连接 Magpie 的本地 metrics consumer；当前桥接只接推理并避免重复外层计量，不直接把另一个完整 ledger 加到 queue。
- **余额自动探测**：[`0d0a1a567804`](https://github.com/yetone/magpie/commit/0d0a1a567804) 可借鉴已探测/未发现结果缓存和“重新探测”。AiTool 已有手动余额估计；若新增真实余额查询，应由用户显式选择 host、单 key 发起、有界 timeout，缓存不把 status read 变成扫描/试探多个供应商接口。
- **MCP server-initiated requests**：Magpie [`855b97a4076f`](https://github.com/yetone/magpie/commit/855b97a4076f) 修 call stream 先注册再发送的竞态。AiTool 的独立 transport 当前明确拒绝 server-initiated 方法，不能只移动 SSE open 顺序就声称支持 roots/list、sampling/elicitation；支持这些协议需单独端到端设计。
- **Antigravity IDE 2.30 Enterprise Gateway**：Magpie [`031938ca9774`](https://github.com/yetone/magpie/commit/031938ca9774) 同时投影旧 `.antigravity/settings.json` 和新 `.gemini/config/config.json`。这是 IDE 桌面接入，不是 AiTool 的 `agy` CLI launch 目录兼容补丁。可以作为新增桌面客户端另立阶段，各文件备份/归属恢复独立，保留 userSettings/plugins。
- **PII 内容过滤、自动记忆、billion-context、独立 compaction model、多租户 tunnel 和整套插件商店**：涉及正文处理、推理链或新执行引擎，不纳入本轮优先增量；默认 opt-in 与隐私边界必须另行确定。

## 已有能力与排除项

- TokenTracker 新增 **Pi analytics session browser** 的主线提交 `a2483443ee2f`，本地已经通过 `scanOmpSessions(files, { pi: true })` 接入 Pi analytics，也有 CLI transcript 阅读，不重做一遍。CLI Sessions 与 analytics Sessions 是不同入口。
- Easy 的 **TPS 总延迟缺省**与两种口径本地已具备，差异是产品缺省偏好；未经偏好要求不改变现有用户存储值。**SOCKS5/SOCKS5h** 的本地 typed writer 探针已通过；YAML plain apostrophe 修的是上游自写 scanner，本地用 `yaml` 库，不复制另一套 lexer。
- Easy 的 **模型排除取消后重新恢复旧布局**在最终主线已经撤回；另一项 **openai-compatible 不支持 per-key toggles** 本地已经按真实能力区分并跳转共享映射。
- **隐藏窗口停轮询**本地已有 `useVisiblePolling`。Easy idle collector TCP/HTTP 队列退避可复核相应 fallback 路径，但本地主链是 RESP subscription，不能把“每秒空 HTTP poll”当作全体路径的既有缺陷。
- cc-switch 的 **CLAUDE_CODE_SUBAGENT_MODEL_FORCE provider-exclusive** 本地 `floor.js` 已包含；**Claude quota credential owner 校验**本地查询前后也已核对 native owner。可以复用其回归思路，不能列为本地未实施的新安全修复。
- 各项目的应用发布、自动更新渠道、赞助列表、多语种整套扩充、原生窗口实现细节不优先于以上差距；个人 fork 不接上游 release/version/npm/Homebrew 流程。

## 推荐实施顺序和验证边界

1. **数据与登录正确性**：ordinal fork → 云登录共享 refresh → 新模型/到期价格 → agy identity/quota → Insiders analytics。统计迁移连续两轮 sync；账号场景覆盖换号、登出、旧结果、401/429/503 与所选目录。
2. **核心与短增量**：实际 8.0.67/两个插件 ABI 验收后更新新安装基线；typed fields/error code；DSH performance 和 Kimi wallet。核心升级不替代本地云 refresh 或 Codex fork parser 修复。
3. **管理效率**：Copilot native BYOK → quota 搜索/分页及 catalog 手动刷新 → Skill 新建/重同步/读列表减负 → 临时聊天分组。复用 copy registry 和主题/响应式组件，按变更补 meaningful regression 和浏览器验证。
4. **按实际使用扩展**：WorkBuddy native account/IPC → Alibaba AK 额度 → MCP headers 多账号，再考虑 OAuth 多账号/共享 env/IDE 2.30。每项保持私有存储、修订与恢复 receipts。

原始证据目录：`/tmp/aitool-upstream-review-20261112-xk8qwl3v/`，包含五份 snapshot/release、完整 commits/分页 compare、87 份重点 commit details、17 份 fixed HEAD source、`probes.cjs` / `probe-results.json`、`additional-probes.cjs` / `additional-probe-results.json` 及 SHA-256 `manifest.json`。文中的关键行为和固定提交亦已记入本报告，临时目录不属于部署或 npm artifacts。

CLIProxyAPI、cc-switch、Magpie aggregate compare 的文件表均达到 GitHub **300 项上限**，因此另外下载重点 commit patches 和固定源码。这是完整提交清单加重点模块审阅，**不是所有文件逐行审计**。没有运行五个上游的完整测试、供应商真实登录/额度/计费、native Codex 0.167、Windows/macOS/WSL、WorkBuddy IPC 或新版 core smoke。前述全量测试验证的是已提交的当前 AiTool 代码；候选功能并未因现有测试通过而被宣称已通过验收。
