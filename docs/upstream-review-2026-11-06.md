# 五上游增量评估 — 2026-11-06

本文保留实施前的固定快照与差距判断。用户随后授权按推荐顺序执行，实际完成内容和验收边界见 [实施与验收](upstream-integration-2026-11-06.md)。

**建议先引入代理核心 v8.0.58、统计归属与额度兼容修复，再做跨会话正文搜索和 Cursor 浏览器连接。** Magpie 的 MCP 路径变量、WorkBuddy 登录与额外 credits，以及 Easy 的路由备注也有明确收益。已有的标签、连接池、MCP 导入导出、Skill 文件阅读、TLS 和原生插件不需要重新实现。

对照 AiTool `2d83774`（完整提交见本地 Git 历史），包括 [11 月 3 日五上游融合](upstream-integration-2026-11-03.md) 和 [11 月 5 日 Easy 融合](easy-upstream-integration-2026-11-05.md)。本轮只增加评估文档与索引；没有修改业务代码、升级本机核心或使用真实账号。

## 固定快照

北京时间 2026-11-06 23:14 起查询 GitHub，固定各项目主线 SHA，分别解析最新正式版的提交。TokenTracker、cc-switch、Magpie 从 11 月 3 日已融合快照比较；Easy 和核心从 11 月 5 日已融合快照比较。Magpie 社区插件作为补充来源，不计为第六个基座项目。

| 上游 | 比较起点 | 本次主线 SHA | 最新正式版 / tag SHA | 增量提交 |
| --- | --- | --- | --- | --- |
| [TokenTracker](https://github.com/xiufengsun/TokenTracker) | `ce8bc2da3d341d3280a5a86a2525b185835f1410` | `6ec5473b569ba36b64d477dd238dc06593a67b08` | [v1.5.12](https://github.com/xiufengsun/TokenTracker/releases/tag/v1.5.12) / 同主线 | 46 |
| [cc-switch](https://github.com/farion1231/cc-switch) | `7afceec14b977ecc2f4373e8ffb40e7223b435ac` | `deb6d5a19210f79ee8e9fc8af92429e85604bf6b` | [v4.0.26](https://github.com/farion1231/cc-switch/releases/tag/v4.0.26) / `f621d4216189ef06bcc6acd3588c84937b9794e1` | 52 |
| [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI) | `feaa0547b4d91dcc282371fd9071225b0a051c5b` | `3410b88794804588c6ef6c790b17de68fd7c1120` | [v0.3.77](https://github.com/router-for-me/EasyCLIProxyAPI/releases/tag/v0.3.77) / 同主线 | 70 |
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | `78a9cc9aaa8ae90a66300d9cbddfe7c894307622` | `e5e6ad1e1b91fc20ab9964e6fb22c0c269b9d882` | [v8.0.58](https://github.com/router-for-me/CLIProxyAPI/releases/tag/v8.0.58) / 同主线 | 33 |
| [Magpie](https://github.com/yetone/magpie) | `93b1b49047edb27f736a98bdb2c3a0c216247d28` | `80ae904c23221cfc3d39e77931b144b9f5d9d1cb` | [v0.1.3183](https://github.com/yetone/magpie/releases/tag/v0.1.3183) / `ecc26a3394f344fc9f9b4a006803be162350b98e` | 413 |
| Magpie [社区插件](https://github.com/magpie-community/plugins) | `7ea611975a40675a6b8e70cb26bba2b4525304d0` | `35ddd0d9bc92ee12fef33bf5d1731fc47ce21184` | 各插件独立版本 | 113 |

六份 compare 共 **727 条提交**，包含合并、发布、文档及后续撤回。cc-switch 有 **14 条提交在 v4.0.26 之后**，包括正文搜索；Magpie 主线多出的 1 条是路由分组独立页面。下文不把这些说成已发布正式版功能。

## 第一批：已有能力的可靠性修复

### 1. 外部核心 8.0.54 → 8.0.58

**高优先级；修改小，联调中等。** 当前 `core-version.txt` 为 `8.0.54`。本次增量的实际价值主要是请求边界与协议兼容：

- [`c3938b72`](https://github.com/router-for-me/CLIProxyAPI/commit/c3938b72bdaa)：Claude policy/cyber 拒绝与 Gemini 流式过滤归为请求错误，避免单个请求触发凭据冷却；后续提交补充流级证据和最终错误日志。
- [`1d4e0549`](https://github.com/router-for-me/CLIProxyAPI/commit/1d4e05497816)：保留上游终止响应；只有明确的凭据拒绝才按凭据处理，减少无意义换号、刷新与冷却。
- [`1c537211`](https://github.com/router-for-me/CLIProxyAPI/commit/1c5372116735)：`count_tokens` 的 501/不支持能力不影响正常推理可用性。
- [`d57270f4`](https://github.com/router-for-me/CLIProxyAPI/commit/d57270f465cc)、[`fb77445f`](https://github.com/router-for-me/CLIProxyAPI/commit/fb77445f0454)：Codex remote compaction v2，覆盖 OpenAI-compatible 和原生 Devin 路由，支持压缩触发、摘要回放及 SSE。
- [`8c9a7851`](https://github.com/router-for-me/CLIProxyAPI/commit/8c9a78518e39)：Responses 客户端 `tool_search` 转 Chat 时，工具发现及结果往返仍成立。
- [`55c05f70`](https://github.com/router-for-me/CLIProxyAPI/commit/55c05f703302)：Gemini 工具结果的角色、调用配对与 thought signature 转换；另外补 thinking 内容数组、小输出预算和插件 TTFT。
- GPT Image 2.6 及 Responses-Lite 图片兼容有新增，最终 [`d1e5cc60`](https://github.com/router-for-me/CLIProxyAPI/commit/d1e5cc607acd) 明确拒绝不支持的 hosted image 请求，不能解读成所有上游都能生成图片。

继续使用独立二进制。先扩展 `scripts/acceptance/proxy-core-smoke.cjs`，验证四协议 JSON/SSE、取消、RESP 连续性、ETag、插件 ABI，以及上述拒绝/501/压缩/tool_search 场景，再更新新安装 pin。原有 semantic-router 和 weekly-reset-priority 需要跟新宿主重验。pin 更新不替换已有安装。本轮没有下载运行 v8.0.58 二进制，不能宣称已解决以前观察到的全部截断 SSE 问题。

### 2. TokenTracker 的统计兼容修复

**高优先级；前两项小，Codex 归属与历史修复中等。** 已用 Node 24 合成数据确认本地存在以下差距。

| 候选 | 本地证据 | 融合方式 |
| --- | --- | --- |
| **ZCode `providerId` 新拼写** | `rollout.js:opencodeMessageProvider()` 只读 `providerID` 和 `model.providerID`。同一 native provider 用旧字段返回 true，用 `providerId` 返回 false，会被 `isZcodeNativeMessage()` 丢掉。 | 引入 [`559d7c7f`](https://github.com/xiufengsun/TokenTracker/commit/559d7c7f9253) 的兼容兜底，继续按 provider 排除 anthropic/openai/google 镜像；补旧消息历史回填，保留 native model_usage 的重叠边界和当前 ZCode 保守修复。 |
| **Cursor 零 Token 请求与纯缓存行** | CSV 中有模型的 0-token 请求返回 0 行；Cache Read=500、Total Tokens=0 也返回 0 行。后续 `parseCursorApiIncremental()` 还会再次跳过零用量。 | 引入 [`dc0c5ff5`](https://github.com/xiufengsun/TokenTracker/commit/dc0c5ff5f896)，两层保留 0-token/1-request；按 token 分列判断纯缓存记录。保留现有部分 CSV 的历史范围保护。 |
| **Codex 未知模型归属** | 同半小时三份独立日志应为 Astra=110、Sol=220、unknown=55；本地实际 Astra=110、Sol=275，unknown 消失。第二轮新增 0，说明稳定地误归属。 | 借鉴 [`ae64e97c`](https://github.com/xiufengsun/TokenTracker/commit/ae64e97c06c9) 的 observed-only 策略，未知量保留未知，不用同时间段更忙的模型推断。升级保留无 version 的现有 model buckets；追加纠正旧合并行，保持总量与第二轮幂等。 |

Codex 已有的分页、原生 fork 父链与未解析延迟提交继续保留。不能整体替换解析器或共享游标，也不能把 Gemini reasoning/缓存语义套到 Codex。

### 3. 免费套餐与额度失败兜底

**高优先级；免费套餐修复小到中，四来源缓存中等。**

- **Antigravity 免费账号**：[`56c5f27c`](https://github.com/xiufengsun/TokenTracker/commit/56c5f27c433a) 区分 `403 SUBSCRIPTION_REQUIRED` 与真正登录失败，前者回退官方 `fetchAvailableModels` 的 `quotaInfo`。本地合成响应被判为 `AUTH_EXPIRED`，并没有该回退。保留现有总超时预算、取消和缓存；真实 401/403 仍要求认证，套餐限制不触发刷新循环。
- **Gemini / Kiro / Copilot / Devin last-good 磁盘缓存**：分别来源 [`d157a1f7`](https://github.com/xiufengsun/TokenTracker/commit/d157a1f7711a)、[`cade07fd`](https://github.com/xiufengsun/TokenTracker/commit/cade07fdca05)、[`ab16dcde`](https://github.com/xiufengsun/TokenTracker/commit/ab16dcde6b79)、[`6fcb3bff`](https://github.com/xiufengsun/TokenTracker/commit/6fcb3bffba6a)。本地这四条链仍直接返回错误，Devin 最终组装也没有该磁盘兜底。沿用已有额度缓存的凭据范围隔离、reset 清理、采集时间/stale 展示，认证拒绝与账号变化不能被旧额度掩盖，隐藏卡片仍停止查询。
- **Claude 自定义后端的额度说明与统计来源**：[`0bb9ffd5`](https://github.com/xiufengsun/TokenTracker/commit/0bb9ffd57b2a) 让自定义后端与官方订阅区分。本地缺 `claude-backend.js` 的对应检测，Limits 的 Claude 路径主要依赖 OAuth。建议结合当前配置环境与 Provider Switch 展示实际后端、可查询的 coding plan 或额度不可用原因；保存的官方账号仍可独立查询。来源注记只存本地，历史重扫保持已记录费用。

### 4. OpenCode 2 的会话缓存键

**高优先级；小到中。** Magpie [`6bc5702c`](https://github.com/yetone/magpie/commit/6bc5702cd460) 核对 OpenCode 2.2.5：v1 的 `options.setCacheKey` 转成 v2 `compatibility.supportsPromptCacheKey`，客户端才发送会话 `prompt_cache_key`。

本地 `local-presets.js` 已设置 `setCacheKey:true`，但 `opencode-provider.js:toNative()` 只把整个 options 复制成 settings。合成输出得到 `settings.setCacheKey:true`，没有 `compatibility.supportsPromptCacheKey`。补布局转换并保留显式 false；扩到使用 AiTool 代理的已知兼容 provider。对于外部 provider，依据原生能力/显式设置启用，不统一强开。

Magpie 还处理 OpenCode 1 的 camelCase `promptCacheKey`；这部分应核对核心转发链，不能只改客户端配置后宣称全链缓存已生效。验收需记录对应 OpenCode 版本发出的请求，不能仅检查 JSON。

### 5. DSH headless 凭据与目录

**使用 headless 时高优先级；小到中。** cc-switch [`420646d8`](https://github.com/farion1231/cc-switch/commit/420646d8a542) 修复：原生 headless 默认关闭托管凭据存储，`.credentials.yaml` 中的 key 通过 `apiKeyEnv` 引用时仍报 `MISSING_CREDENTIAL`。

本地 `dsh.js:stage()` 能写 refs，合成输出没有恢复 `credentials` 的行。建议只在现有 headless profile 使用托管 key、且没有用户显式 credentials 行时添加 `id: credentials / disabled:false`；保留原生锁、跨 profile 事务与回收归属，尊重显式禁用。

[`81a9fa79`](https://github.com/farion1231/cc-switch/commit/81a9fa79d336) 的 DSH 自定义目录也值得补。本地支持 `DSH_HOME`，但配置环境白名单只有 Claude/Codex/Gemini/OpenCode/Pi/Kimi/ZCode。扩到 DSH 时让账号、MCP、provider、启动参数和恢复记录使用同一目录，不只增加一个路径输入框。

## 第二批：值得新增的功能

| 候选 | 用户收益、当前差距与接法 | 优先级 / 工作量 |
| --- | --- | --- |
| **跨会话正文搜索** | cc-switch 主线 [`deb6d5a1`](https://github.com/farion1231/cc-switch/commit/deb6d5a19210)。输入报错、函数名或以前讨论的内容，返回命中会话、摘录并跳到对应消息。本地列表 `filterSessions()` 只筛标题/摘要/目录/ID，正文搜索局限于已打开会话。采用独立本地 FTS5 索引、默认关闭、关闭删除；用户/assistant 可见正文按 revision 增量，中文与代码子串可查，索引进度可取消。继承当前根目录校验、分页/fork、完整正文 revision 和有界加载；索引不进入上传或配置备份。上游也有每条 20,000 字符和返回上限，产品要表达覆盖边界。 | **高 / 大**；本轮最有价值的新功能，尚不属于 v4.0.26 |
| **Cursor 浏览器连接** | TokenTracker [`f2fd7938`](https://github.com/xiufengsun/TokenTracker/commit/f2fd7938918f)。新版 Cursor 加密本地 token，现有 `extractCursorAuth()` 依赖 DB 明文，可能无法查额度和导入 CSV。新增 Connect/Disconnect，PKCE + 短期内存 verifier，验证账号后保存本地 0600 access token；额度与独立 sync 共享，取消/失败保留旧连接。上游用 Cursor 内部客户端端点，需真实浏览器验证，不能当成稳定第三方 OAuth 标准。 | **高 / 中到大** |
| **MCP 命令路径变量** | Magpie [`6ddfc158`](https://github.com/yetone/magpie/commit/6ddfc15843a7)。`$HOME/bin/server`、`~/bin/server` 可跨机器使用。现有 envrefs 只识别 `${NAME}`，Codex 对 command/args 插值直接拒绝；`$HOME`/`~` 会原样进入启动链。保留 SSOT 原文，按客户端支持映射路径引用，AiTool 检查/Hub 在进程里展开；令牌参数继续使用原生引用或进程注入，不能照搬把秘密展开进文件的做法。 | **中高 / 中** |
| **WorkBuddy 企业微信登录与额外 credits** | 社区 [`a90b7aa4`](https://github.com/magpie-community/plugins/commit/a90b7aa41d6a) 把登录版本从 2.0.0 调整为对应桌面版本，让国内页显示企业微信。本地 `begin()` 仍固定 2.0.0。额度采用最终 [`5026f636`](https://github.com/magpie-community/plugins/commit/5026f6362ec5) 的套餐/额外/合计关系，保留分别到期信息；本地 Limits 已查 paid/free 明细，Proxy adapter 的 `quota()` 主要只有 summary，需补同账号明细一致性。不能把本地 UI 变化说成已修复核心调度。 | **中高 / 中**；常用 WorkBuddy 时前移 |
| **MCP“需要登录”状态** | cc-switch [`65f6e68`](https://github.com/farion1231/cc-switch/commit/65f6e682ad9c)。OAuth MCP 返回 401，显示已到达服务、需要客户端登录。本地已有 authorization reason，但状态仍 failed，提示较笼统。增加独立状态及本地化说明，保留真正网络/协议失败，检查不启动登录或读取别的客户端 OAuth。 | **中 / 小到中** |
| **路由备注与逐 Key 可读名称** | Easy [`a358bd9f`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/a358bd9f6e71) 及按 key hash 修复。当前 `routing-ladder.jsx` 的逐 Key 优先级、统计与预览主要按位置表达。复用 `usage-labels.js` 的备注与稳定摘要匹配，让路由行和保存预览能看出具体账号/key；继续不显示原 key，并保留重名/删除冲突保护。 | **中 / 小到中** |
| **Skill“仅手动调用”、自有备注、同源新增发现** | Magpie [`adcb6910`](https://github.com/yetone/magpie/commit/adcb69107c89)、[`50265256`](https://github.com/yetone/magpie/commit/50265256ba56)、[`77bda84a`](https://github.com/yetone/magpie/commit/77bda84a6f69)。本地 metadata 主要读 name/description；可显示 `disable-model-invocation`，备注只存 AiTool registry。更新时列出源仓库新增 Skill，以安装/忽略处理。通用 git/本地 folder 的持续发现需要扩当前来源模型，本地 `installSkill()` 仍要求 GitHub 信息，不能包装成一个小开关。 | **中 / 前两项小，来源发现中到大** |
| **IP 检查存储容错与排行榜延后加载** | TokenTracker [`0e4e20a5`](https://github.com/xiufengsun/TokenTracker/commit/0e4e20a5f5f2)。本地 IP history 写入/删除仍可能抛存储异常；`CommunityStatsModal` 虽 lazy，却一直挂载。历史存储失败不阻断 IP 检查，统计弹窗打开时才挂载，可顺手引入。 | **中 / 小** |
| **Grok 定价与新预设** | TokenTracker [`669e989f`](https://github.com/xiufengsun/TokenTracker/commit/669e989f6eeb) 给裸 ID `grok-4.7` / `grok-4.7-build-fast` 加 exact 价，本地目前只有 Cursor 专用 exact；补固定来源、五份 edge 一致性。上游平价表仅表示短上下文，长上下文不能由半小时聚合反推。cc-switch 的 Grok/Kimi/Qwen/Mistral/Genesis 预设可按官方目录逐项更新，只影响新预设，保留已保存卡片。 | **中 / 小到中** |
| **Grok Build 终端启动** | cc-switch 主线 [`89409412`](https://github.com/farion1231/cc-switch/commit/894094125b60)。本地已有 Grok 配置及 Sessions resume 字符串，但通用 `launchNative()` 白名单未含 grokbuild。复用终端 broker、所选目录及参数校验，提供与 Claude/Codex 一致的启动入口。 | **按需 / 中**；尚不属于 v4.0.26 |
| **Antigravity IDE 原生 SQLite 用量** | Magpie [`783537e8`](https://github.com/yetone/magpie/commit/783537e81033) 读取 conversations/*.db 的 steps/gen_metadata protobuf，只读非加密用量与模型元数据。AiTool 的 agy transcript 阅读主要走 brain JSONL；需进一步对照已有 Antigravity 提取/统计链，确认覆盖与去重后再接。该更新没有证明能读加密正文。 | **按需 / 中到大，先做 fixtures 对照** |

## 已有、需核对或暂缓

- **Codex Fast 目录档位**：cc-switch [`62688ab3`](https://github.com/farion1231/cc-switch/commit/62688ab38f9f) 新增卡片开关。本地 catalog 已保留并校验 speed tiers，也有 provider 开关，无需重新实现；可核对原生 Responses 与 Chat 转换的生效范围。并发字段还应对照所用 Codex 版本核对 `max_threads` 与本地 `max_concurrent_threads_per_session`，当前没有原生运行证据，不判定已复现同款 bug。
- **Easy v0.3.77 的 TLS 修复**：真实 listener、证书持久化、保存失败保护、健康状态、恢复预算，本地 11 月 5 日已实现。上游新增任意 target 和核心 HTTPS 连接能力与本地固定 loopback HTTP core 的约束不同，按需要扩展，不重新移植 Rust 宿主。
- **Easy 高级设置**：`request-retry`、Codex 压缩阈值、Claude upstream header defaults 已在本地后端白名单覆盖。trusted proxies 可在确实使用外部 TLS/反代时补原生 IP/CIDR 校验；不要复用会 lower-case 且限制单项 128 字符的任意字符串列表去存敏感词，也不引入自动指令重写。
- **额度套餐名**：cc-switch Auth Center/官方卡片更新有参考价值，AiTool 已有多处 plan_label 与账户额度摘要；优先补具体遗漏，避免新建另一套查询缓存。
- **代理重定向凭据保护**：Magpie 最近集中补强。AiTool 的 WorkBuddy/Magpie adapter 和 MCP 检查/Hub 已拒绝重定向，不是同款新缺口。TLS 入站 forwarded headers 仍可做明确的信任边界核对，核心与适配器分层处理。
- **上游撤回的 Cursor safe-storage 解密**：`2bdcc0f9` 已被 `c5245c7f` 撤回，采用最终浏览器连接方案。macOS Dynamic Island notch 改动 `03b1bd89` 也已撤回，不从提交标题直接挑入。
- **TokenTracker DeepSeek Flash 日夜定价**：本地 curated 已有两种 ID 与日夜说明，先核对五份 edge 的日历匹配范围，不把它当成本地完全没有的新价表。
- **界面密度/缩放、插件精选商店、自定义日期、远程 MCP、浏览器自动化、记忆/裁剪中间件**：按实际需求另做设计。AiTool 已有日期筛选、显式插件安装与调用边界；这些功能会引入更大状态或新的正文发送范围，当前收益低于统计修复和全文搜索。
- **发布、billing、赞助、共享云修复与整套第二代理**：个人 fork 不接上游发布体系，不部署它拥有的服务，也不移植另一套网关/插件宿主。

## 建议实施顺序

1. ZCode 字段、Cursor 请求/缓存记录、Codex observed 归属与历史纠正；连续两轮隔离 sync，确认其他来源不变。
2. 真实核心 v8.0.58 隔离 smoke/插件 ABI；Antigravity 免费套餐、四来源 last-good、OpenCode 缓存键；按使用补 DSH headless。
3. Cursor Connect 和 Claude 当前后端额度说明；WorkBuddy 登录/额度一致性、MCP 路径变量/登录状态、路由备注及小型存储容错。
4. 独立实现跨会话 FTS 搜索，验证本地索引生命周期、中文/代码匹配、跳转定位、fork/revision 失效与长消息覆盖。
5. Skill metadata/新增发现、预设、Grok 终端及 Antigravity 原生数据按使用情况续接。

## 本轮证据与限制

GitHub 六份 compare 已完整分页读取 **727 条提交清单**；结合重点单提交 patch、固定 SHA 原始文件与本地源码评估。Magpie 和社区插件的 aggregate 文件清单达到 GitHub 300 项上限；Magpie/cc-switch 全源码归档下载不完整，重点文件改用固定 ref 的 GitHub contents 获取。因此只声称重点模块对照，不声称逐文件全量审计全部上游变化。

Node **24.22.0** 的临时探针实际验证了 ZCode 字段、Cursor CSV、OpenCode native 转换、Antigravity 403、DSH refs/profile 输出与 Codex 模型归属。Codex 连续两轮解析确认第二轮 **新增事件 0、队列无新增**；其他项目为纯函数/模拟 HTTP，不访问用户文件或供应商。

快照、提交 patch、探针脚本和结果暂存 `/tmp/aitool-upstream-review-20261106/`。本轮未运行全量业务测试/生产构建，未实测 v8.0.58、OpenCode 请求缓存、Cursor 企业登录、WorkBuddy 企业微信、真实额度或 macOS/Windows；这些是实施后的验收项。报告中的上游测试记录不当作 AiTool 已通过的验收。
