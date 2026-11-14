# 五上游增量评估 — 2026-11-14

**建议下一批先做 Qoder 缓存计量、Codex 原生 profile 切换、ZCode 配置校验和代理定价别名，再验证核心 8.0.69；新增功能优先考虑第三方模型 Tool Search、Kimi 桌面 Work 用量，以及从仓库导入子代理角色。** macOS 固定主题修复可一起做。上一轮的 Copilot BYOK、AGY 1.5、Kimi booster、模型刷新和 Skill 管理已经落地，不重复算新增。

对照本地 `8e28761`、[上一轮评估](upstream-review-2026-11-12.md)和 [November 13 融合记录](upstream-integration-2026-11-13.md)。本轮只评估并补充文档，没有修改运行时代码、真实配置、账号或已安装核心。

## 固定快照

北京时间 **2026-11-14 11:37** 固定主线 SHA 和最新正式 release。以 11 月 12 日报告的五个主线 SHA 为比较起点，分页取得主线 **343 条**增量；Easy 正式标签另有主线未包含的 **9 条**，合计 **352 条不同提交**，包含发布、合并、文档和撤回。另检查核心从本地 pin 对应 tag 到新版 release 的完整范围。

| 项目 | 固定主线 SHA | 最新正式版 / tag SHA | 本轮主线增量 |
| --- | --- | --- | --- |
| [TokenTracker](https://github.com/xiufengsun/TokenTracker) | `6e1dae770bd5f4d343c74d4bdd11ec67152e5e4e` | [v1.5.20](https://github.com/xiufengsun/TokenTracker/releases/tag/v1.5.20) / 同主线 | 7 |
| [cc-switch](https://github.com/farion1231/cc-switch) | `8c76bfe1e2628fe385b2c009020036d85510b01d` | [v4.0.31](https://github.com/farion1231/cc-switch/releases/tag/v4.0.31) / `3c76d3bda670297dd8c27d7d9be9b18a4c9143f5` | 6 |
| [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI) | `d2d766706c4e0346c3c8ea87d1ca486ddcfd48c9` | [v0.3.101](https://github.com/router-for-me/EasyCLIProxyAPI/releases/tag/v0.3.101) / `1ae33b3b98e99923bd24e8f24873124cfff4d8dc` | 10，正式标签另加 9 |
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | `1aaf56bc6a0fc6fce19049ba7ae8554c882304a6` | [v8.0.69](https://github.com/router-for-me/CLIProxyAPI/releases/tag/v8.0.69) / `f7ae8feeb3710319f524730849fbe32fde1751e4` | 13 |
| [Magpie](https://github.com/yetone/magpie) | `a83fe2325291546a30f1891e59f4368e90f9e22b` | [v0.1.4113](https://github.com/yetone/magpie/releases/tag/v0.1.4113) / `e0889719c8cbb08a63edabc8d48727ec65e45e4c` | 307 |

cc-switch 的 6 条增量都在正式版之后；此前暂缓的 WorkBuddy 能力已随 v4.0.31 正式发布。Easy 的 v0.3.101 位于比本次主线更新的提交，不能只读默认分支；其 Codex profile、ZCode 和请求列修复已纳入本报告。核心正式版后的 1 条提交只是 README；Magpie 正式版后的 1 条只是选中控件的主题色。

## 优先融合：正确性与兼容性

### 1. Qoder 新 JSONL 格式不再重复计缓存

来源：TokenTracker [`8dbf8d8e273b`](https://github.com/xiufengsun/TokenTracker/commit/8dbf8d8e273bbd3511f5730fc31c3cdb581d19b1)。**优先级高，工作量中。**

上游区分携带有限数值 `context_usage_ratio` 的 remote-chat 记录：它的 `input_tokens` 已包含缓存；旧的 Anthropic 形状仍是各列分开。当前 [rollout.js](../src/lib/rollout.js) 的 `normalizeQoderNewTokens()` 对两种记录都相加。

隔离函数探针输入：input **10,000**、cache read **8,000**、cache write **500**、output **1,000**、ratio **0.1**。本地得到总量 **19,500**；按新版合同应为 **11,000**，普通 input 应为 **1,500**。去掉 ratio 的旧格式对照仍应保留 19,500。

移植格式判定及缓存不超过输入的检查，覆盖 CN/BYOK、缺字段和异常数值。已有历史不能只改新行：需接入本地 Qoder 贡献账本及受控重算，保留其他来源、项目统计与共享 append-only 队列，连续两轮 sync 验证不重计。该样例证明解析差距，不代表用户历史已有同样规模的偏差。

### 2. Codex 切换时处理真正生效的原生 profile

来源：Easy [`ccfb50c90263`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/ccfb50c90263)，连同 [`afa4464507be`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/afa4464507be)。**优先级高，工作量中。**

当前 [targets.js](../src/lib/provider-switch/targets.js) 在根层写路由，但 [floor.js](../src/lib/provider-switch/floor.js) 未管理 `profile`、`forced_login_method` 和 `cli_auth_credentials_store`。纯投影探针得到：

```toml
profile = "work"
model_provider = "custom" # AiTool 新写入
forced_login_method = "chatgpt"
cli_auth_credentials_store = "keyring"

[profiles.work]
model_provider = "openai" # 原生 profile 仍选旧路由
model = "profile-model"
```

这会留下 profile 覆盖根层路由、强制登录方式和所用凭据存储不一致的风险。上一轮修正的“按 active profile 判断是否允许刷新模型目录”不能替代切换投影本身。

需要明确 profile 的投影策略：保留其非路由有效设置，保存被接管字段，切回或断开时有条件恢复；嵌套表、官方登录 stash、所选配置目录和外部修改都要覆盖。不要仅删除 `profile`，否则 profile 内的思考等级等设置会失效。本轮未运行原生 Codex 验收，确认的是生成配置层的矛盾。

### 3. ZCode 补齐上下文与思考等级校验

来源：Easy [`fe97ca5dc1ce`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/fe97ca5dc1ce)、[`7944f03dc258`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/7944f03dc258)、[`920d185042aa`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/920d185042aa)。**使用 ZCode 时优先级高，工作量小到中。**

[zcode-native.js](../src/lib/provider-switch/zcode-native.js) 的直接校验探针：`contextWindow: 0`、`reasoningLevel.values: []`、`["", "high", "high"]` 均被接受；`maxOutputTokens.max: 0` 已被拒绝。因此应补的是上下文、空白/重复等级及相关规则一致性，现有输出上限校验继续保留。

上游还清理失效模型 ID、去重并保留选择和排序。本地是原生文件编辑器，不能把一次不完整的 `/models` 返回当成删除用户模型的依据。先做明确错误拒绝和可审阅的清理建议；未知模型不要机械填上未经证实的上下文或思考能力。

### 4. 代理成本支持可靠的模型别名

来源：Magpie [`1ca2c62c49ae`](https://github.com/yetone/magpie/commit/1ca2c62c49ae)、[`e8001f73a38c`](https://github.com/yetone/magpie/commit/e8001f73a38c)。**优先级中高，工作量中。**

本地两套定价要分开看：[analytics 定价](../src/lib/pricing/index.js) 已能给 `deepseek-v4.1-flash` 和 `gemini-4-argon-high` 估价；[proxy 定价](../src/lib/proxy/pricing.js) 只按有限的 ID 变形查找，展平 models.dev 时未保留 `canonical_model_id`。

合成 models.dev 探针中，`deepseek-flash` 和 `gemini-4-argon` 本名能找到价格；只给前者带日期的官方 canonical ID 时，`deepseek-v4.1-flash` 查不到；后者的 `-high` 变体也查不到。收益主要在 **Proxy 请求成本和 CLI Sessions 估价**，不是重做 Tokens 页的已有映射。

移植“精确名称优先、制造商 canonical 信息次之、已证明的 effort 后缀最后”的规则。保留 `-max` 等独立 SKU、日期/版本边界及具体变体自身定价；不得改请求路由 ID。本次使用合成索引验证算法，没有宣称当前所有实时价格源都缺这些条目。

### 5. 保留手动选定的明暗主题

来源：TokenTracker [`6e7d287abc1d`](https://github.com/xiufengsun/TokenTracker/commit/6e7d287abc1d4e44a05283b778b44d1ca7887945)。**优先级中，工作量小。**

[native-bridge.js](../dashboard/src/lib/native-bridge.js) 及 macOS 注入脚本会无条件修改 `.dark`，而 `ThemeProvider` 在固定主题时不更新 state。隔离执行桥接监听器：保存主题为 light，推送系统 dark，DOM 仍变 dark，复现这一层的覆盖。

可直接按上游思路修正：只有 system 模式即时写 class，始终刷新系统缓存，固定模式重申用户主题。验收 light/dark/system，以及首次加载和连续系统推送；没有在 Linux 上宣称完成 macOS 原生验证。

### 6. 外部核心升级候选：8.0.67 → 8.0.69

来源：[v8.0.67…v8.0.69](https://github.com/router-for-me/CLIProxyAPI/compare/v8.0.67...v8.0.69)。**优先级高，联调工作量中到大。** 本地 [core-version.txt](../core-version.txt) 为 8.0.67；该 pin 不代表用户实际已安装版本。正式版范围有 20 条提交，其中部分在上次主线快照里已出现，但未进入当时的 8.0.67 正式版。

| 核心更新 | 对 AiTool 的收益 |
| --- | --- |
| [Codex 刷新 claim 释放](https://github.com/router-for-me/CLIProxyAPI/commit/1f5bf2a569c3)、[不明结果恢复退避](https://github.com/router-for-me/CLIProxyAPI/commit/e63179492ee6) | 减少发送前失败遗留刷新占用，以及过期凭据的立即重复调度；继续保留私有恢复 journal。 |
| [Gemini thought signature 往返](https://github.com/router-for-me/CLIProxyAPI/commit/91aca317b06e)、[Claude beta 跨轮保持](https://github.com/router-for-me/CLIProxyAPI/commit/02ec93d004ed) | 改善多轮工具调用、流式签名和继续会话的兼容性。 |
| [MAX_TOKENS → length](https://github.com/router-for-me/CLIProxyAPI/commit/07290e18da93)、[Responses 思考等级校验](https://github.com/router-for-me/CLIProxyAPI/commit/f03f4cd8b082)、[typed thinking parts](https://github.com/router-for-me/CLIProxyAPI/commit/c3a6c7416cd8) | 正确表达截断和思考内容，避免客户端把截断当正常完成。 |
| [Devin 空响应/取消处理](https://github.com/router-for-me/CLIProxyAPI/commit/a9e3ddcf02e3)、[启动失败非零退出](https://github.com/router-for-me/CLIProxyAPI/commit/f93d5cba9511) | 空响应可故障转移，取消流不假报完成，管理器更容易识别启动失败。 |
| [可选停机等待](https://github.com/router-for-me/CLIProxyAPI/commit/73b86c7fb9ab) | `server.shutdown-timeout` 可让在途 HTTP 请求在预算内完成，默认 0 仍立即关闭。 |

停机等待必须同时适配 [manager.js](../src/lib/proxy/manager.js)：当前 SIGTERM 后 **6 秒**就 SIGKILL，单独在核心设置 30 秒无效；还需核对桌面退出预算及 usage bridge 最后一批记录。WebSocket 不属于 HTTP drain 合同。

实施前重跑实际新版二进制的四协议 JSON/SSE、工具往返、取消/截断、usage 唯一计数、桶连续性，以及两个可选插件的 SDK/ABI；通过后再改新安装 pin。TUI 改动无须移植到 Node 管理层，新增 tunnel 不作为本轮默认启用功能。本轮未安装或运行 8.0.69。

## 值得新增的功能

| 候选 | 本地差距、接入方式与优先级 |
| --- | --- |
| **Codex 第三方模型 Tool Search** — Easy [74c6ddcd264b](https://github.com/router-for-me/EasyCLIProxyAPI/commit/74c6ddcd264b) | `catalog.js` 非官方模板固定 `supports_search_tool: false`，探针即使提供 true 字段也仍输出 false。建议增加**逐模型可选能力**及导入、编辑、刷新往返；优先验证 AiTool 路由，保留显式 false 与官方模板。Tool Search 是工具按需发现，不能等同网页搜索。上游全开默认值不宜未经端到端工具验证就照搬。**中高 / 中**。 |
| **Kimi 桌面 Work 用量** — Magpie [18b46f5c2501](https://github.com/yetone/magpie/commit/18b46f5c2501) | Daimon 使用独立 Kimi Code home，位于 `kimi-desktop/daimon-share/daimon/runtime/kimi-code/home` 或自定义 shareDir。临时目录探针确认当前 Kimi Code resolver 不发现它。复用 usage.record 解析，但补 model alias、根目录及多 agent 归属。上游用“当前配置是 loopback”跳过历史，这会误判其他代理/旧配置；本地只能凭可证明的代理归属消重。**使用 Work 时中高 / 中**。 |
| **从仓库导入子代理角色** — Magpie [4e770f733a36](https://github.com/yetone/magpie/commit/4e770f733a36) | 现有 `library-distribution.js` 已有角色创建、预览、分发和恢复，缺仓库发现/勾选导入。可支持 GitHub 目录及本地目录，记录来源文件和初次内容摘要；上游更新只改仍等于导入版本的内容，同名冲突改名，用户修改保留。不同工具的 model/tools/权限字段不能通用投影。**中 / 中**。 |
| **同一上游不同 Key 的价格倍率** — Magpie [a95a7a1cd839](https://github.com/yetone/magpie/commit/a95a7a1cd839) | 适合多 Key 组里 0.5×/1.2×等不同售价。当前 proxy 价格只按模型，手动余额已有 provider + source_hash 身份。可共用该身份做倍率，并与余额估算一致；倍率生效日期、换 Key、历史是否重估应先确定。使用量不变，凭据明文仍不进入日志。**按需中 / 中**。 |
| **MCP 本机启动命令覆盖** — Magpie [741d502d2acc](https://github.com/yetone/magpie/commit/741d502d2acc) | 一个 MCP 在 Linux、Windows、macOS 使用不同命令和参数，共享说明/目标但保留机器路径。与当前“所选原生配置目录”和 envrefs 不同。需要让投影、Hub、检查共用同一解析结果，备份导入不覆盖本机路径。**多机使用时中 / 中**。 |

另有两个适合专项补齐的边界：

- **Pi 外置子代理会话目录**：Magpie [f5553d71030e](https://github.com/yetone/magpie/commit/f5553d71030e)。本地递归扫描已发现普通嵌套子日志，也有官方 no-session 子代理计量；探针仅 `extensions/subagent/config.json` 指向的外置 `defaultSessionDir` 没被发现。此时 `pi-subagent-usage.js` 又因结果带 `sessionFile` 跳过汇总。应验证允许的自定义目录、parentSession 关系及缺失文件回退，防止漏计或重复计量；父子在不同模型上要按自己的模型归属。
- **Linux WebKitGTK 大面积模糊的性能降级**：Magpie [7c37424fcf39](https://github.com/yetone/magpie/commit/7c37424fcf39) 的测量针对关闭合成的全屏 modal。本地也有全屏 `backdrop-blur`，可在实际 Linux Tauri/Wayland 上测量后限定降级；不能把上游 25ms→16ms 的结果当作 AiTool 已测得的提升。

## 上次暂缓项的最新判断

- **WorkBuddy 原生 models.json + 账号/IPC**：cc-switch v4.0.31 已正式发布，是上次暂缓项中最适合继续的一项。本地现有代理客户端接入、订阅 adapter 和 analytics 不等于完整原生账号管理；应另做账号退出检测、私有凭据/加密兼容、缓存额度身份与模型 ID 冲突。常用 WorkBuddy 时可提前，否则排在上述短增量后。
- **Alibaba Token Plan 额度**：仍可做。Magpie [456b5c6c740c](https://github.com/yetone/magpie/commit/456b5c6c740c) 补充 RAM 用户权限诊断；这是所需权限的说明修正，不证明所有 RAM Key 已可用。实施时沿用独立 AK/签名令牌，不能把模型调用 Key 当管理凭据，验证范围仍需真实只读额度请求。
- **MCP 多账号、共享环境变量**：继续作为独立管理扩展；与本机命令覆盖可以共同设计 SSOT/本地差异，但不必绑定同一批上线。

## 不重复移植与暂不采用

- **TokenTracker Claude unknown backend 零价修复**：本地 `claude-backend.js` 仅用于 backend 检测，没有上游 `backend_usage` 排除定价的逻辑，不能据提交标题认定同样零价。
- **TokenTracker 云重建期间回退本地及其竞争修复**：本地没有对应 `cloud-usage-reset` / “Rebuild cloud usage” 流程；如果以后新增该功能，再一并落实读前、读后 marker 检查。现有普通云刷新流程不能直接套用这个缺陷描述。
- **Easy 请求列偏好**：本地 `loadVisibleColumns()` 有“已经提供过的默认列”迁移记录，主动隐藏 Key 不会因旧默认数组判定而重置。保留现有实现。
- **cc-switch 新的 Copilot 卡片绑定账号和 Responses-only 模型修复**：它针对把 GitHub Copilot 订阅作为上游的 Rust 反代；本地当前是 Copilot BYOK/代理客户端，未移植其订阅反代架构，不应放进 BYOK 投影里。以后做该上游时，协议应按 advertised endpoints 判断，不能仅看模型厂商。
- **cc-switch panic 后恢复 Rust Mutex/数据库锁**：本地配置管理在 Node，不能直接套用。可作为“失败后锁释放”的故障注入参考。
- **Magpie Pi 协议切换、AGY 数据库模型归属**：本地已允许 Pi 原生 provider 数据和 AGY gen_metadata 读取，不把整项当缺失；若做专项，再补协议控件或逐 step metadata/WAL 归属差距。Magpie 的 Copilot 长上下文价格查询同样属于其订阅上游。
- **Magpie 分项云配置同步/预览/撤销**：本地有加密备份与多应用 profile 预览恢复，可借用预览版本校验思路；完整 WebDAV/S3/GitHub 配置同步是新子系统，不混入 TokenTracker 用量云同步。
- **Claude 额外付费禁用、advisor 推理引擎、Claude Desktop 克隆、PII/记忆和 tunnel**：涉及新的推理策略、应用接管或正文处理，不能把上游开关直接当成本地能力。ZCode video 也必须先验证外部核心完整转译，不仅添加能力标记。
- 发布流程、赞助、上游插件商店及自动更新灯不接入个人 fork 的 release/npm/Homebrew 流程。

## 建议实施顺序与验证边界

1. **先修可复现差距**：Qoder → Codex profile/auth → ZCode 校验 → proxy 价格别名；顺带固定主题。统计变更验证两轮 sync，配置变更验证切换、回退和外部修改。
2. **再做核心联调**：实际 8.0.69 和两插件 ABI；是否提供停机等待单独决定，但不能遗漏管理器 6 秒上限。
3. **短功能增量**：Tool Search 可配置 → Kimi Work / Pi 外置日志 → 角色仓库导入。
4. **按使用场景扩展**：WorkBuddy native → Key 倍率 / Alibaba 额度 → MCP 本机覆盖与多账号。

证据目录：`/tmp/aitool-upstream-review-20261114-bw1ut1jx/`。已下载 **76 份提交详情**与 **20 份固定 SHA 源码**，重点核对候选模块，并用 Node **24.22.0** 执行 `probes.cjs`：Qoder、ZCode 校验、Codex profile、Tool Search、主题监听器、Pi/Kimi 目录和定价别名。输入均为合成数据和临时目录；真实配置与账号未读写。`probe-results.json` 记录具体观察，`manifest.json` 记录下载证据摘要。

Magpie aggregate compare 的文件表达到 GitHub 300 项上限，已用重点提交详情和固定源码补充；这不是五个项目所有文件的逐行审计。本轮未修改运行时代码，因此未重跑全量测试或构建；没有运行原生 Codex/ZCode、真实供应商计费、macOS/Windows/WSL、8.0.69 或新版插件。报告中的上游测试描述不等于本地通过验收。
