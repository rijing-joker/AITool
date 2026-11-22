# 2026-11-18 五上游融合实施计划

承接原会话，把 [五上游评估](upstream-review-2026-11-18.md) 转成可执行计划。**制定本计划时，下列实施项均未完成；执行进度与实际验收见 [实施记录](upstream-integration-2026-11-18.md)。** 规划的代码基线为 `f345467`，前一个运行时代码提交为 `01c6866`。沿用评估中固定的五个 SHA 和核心 8.0.76，不以之后变化的主线替换已审阅范围。

建议顺序：**先修四项确定的正确性问题 → 补成本与原生兼容 → 验证核心和插件 → 增加常规功能 → 完成账号、删除和 ACP 专项。** 各项独立提交到 `dev`，不把统计迁移、凭据适配和新推理引擎塞进同一个大提交。

## 梳理完成与当前证据

原会话在北京时间 2026-11-18 重新读取源码、上游证据和提交状态，重跑 `/tmp/aitool-upstream-review-20261118-ygfs0fqo/probes.cjs`。本次续接核对保存的探针结果与源码调用点，运行时代码仍处于同一基线。证据与评估一致：

| 项目 | 当前观察 | 规划结论 |
| --- | --- | --- |
| Kimi 引用 | 删除仅在 secondary pool 中使用的 provider 后留下 `poolOnly` | 引用校验是池编辑器的前置项 |
| Qoder 归属 | 同 session 显式 runtime 模型后，12 tokens 仍归 `auto`；第二次不重计 | 改模型时间线，保留现有贡献消重 |
| Gemini 模型发现 | 发出 `/v1/models` + Bearer | 修改 Provider Switch 的发现协议；Proxy 上游发现已另有 Gemini 原生实现 |
| Interactions 健康 | 旧 SSE 可识别，新 delta / completed 误报；只有 thinking 的预算耗尽缺状态 | 同时修改 Node 解析、客户端类型、请求预算和结果 UI |
| Proxy 档位成本 | 合成 default / priority / ultrafast 均为 $0.06 | 所有请求成本调用点共用按实际档位定价的入口 |
| T3 发现 | 临时 T3 transcript 存在，列表为空 | 所有 AGY 根目录消费者共用发现与完整性结果 |
| MCP home | `$USERPROFILE`、`~/` 可解析，`%USERPROFILE%` 原样保留 | 小范围扩展命令和参数解析 |

源码核对还确定了两个容易实施错的位置：

- `skills-manager.js` 管理仓库下载、安装和更新；`provider-switch/skills.js` 管理本地清单和原生投影。多 forge 支持放在下载层，并让投影层继续消费已验证的本地目录。
- 当前 `session-analytics.js` 的独立侧车扫描没有 Qoder/AGY。Qoder 和 AGY 的现有用量分析来自 `rollout.js` 入队。实现共享归属/原生 usage reader 时要覆盖真实存在的消费者，不能声称修复一个不存在的 scanner；新增会话级性能需要在 A2 明确注册来源和缓存版本。

之前报告保存了完整分页提交列表、75 份提交详情、22 份固定源码与探针。本次不是重新开展所有上游文件逐行审计；无需重复梳理已确认的阶段性范围。官方价格、原生客户端行为和平台凭据仍按下面的实施验收取得证据。

## 全部推荐项与依赖

工作量“小 / 中 / 大”表示实现和验证复杂度，不承诺工期。下表覆盖评估的七项修复/兼容建议、十一项新增功能及 ACP 专项；其中成本、性能和两家控制台额度拆成独立工作包。

| ID | 工作包 | 阶段 | 前置依赖 | 工作量 |
| --- | --- | --- | --- | --- |
| K1 | Kimi 引用与 pool/default/effort 一致性 | A | 原生配置合同核对 | 中 |
| Q1 | Qoder runtime-config 模型时间线与历史重归属 | A | 现有贡献账本 | 中 |
| G1 | Gemini 原生模型发现 | A | 现有发现 API | 小到中 |
| H1 | 新 SSE 与预算耗尽健康状态 | A | 现有 probe/API/UI | 小到中 |
| M1 | MCP `%USERPROFILE%` home 展开 | A | 现有 envref resolver | 小 |
| A1 | AGY 原生 generation 模型/角色归属 | B | 原生 metadata 固定样例 | 中 |
| P1 | Hydrogen/Muse Wonder/Qwen4 Max 与可靠别名价格 | B | 官方价格证据；A1 提供原生角色身份 | 中 |
| P2 | Proxy 实际速度档位成本与手动余额一致性 | B | 原生实际档位 metadata、定价源 | 中 |
| C1 | Claude 热切换撤销旧 env | B | 实际客户端验证、现有投影锁/receipt | 中 |
| R1 | 核心 8.0.76 与两插件 SDK/ABI | B | A 阶段；扩展实际核心验收 | 中到大 |
| T1 | T3 Antigravity profiles 的统一发现 | C | A1 的共享原生 usage reader | 中 |
| S1 | GitLab/Gitea/Forgejo Skill 仓库 | C | 仓库身份与版本迁移设计 | 中到大 |
| K2 | Kimi 主模型思考与子代理 pool 编辑器 | C | K1 | 中 |
| A2 | AGY 原生 TTFT/调用时长与会话性能消费 | C | A1、T1 | 中 |
| U1 | 同模型按供应商的性能排行 | C | P2；Proxy 请求 metadata | 中 |
| U2 | 固定答案、工具调用与耗时对比 | C | H1、U1、R1 | 中 |
| L1 | Slash command 库、原生导入、分发与恢复 | C | 现有 library/prompt/skill 事务 | 中 |
| O1 | Ollama Cloud 套餐额度 | C | 现有 quota 身份/缓存 | 小到中 |
| Q2 | Qwen AI 平台 Token Plan | D | 官方控制台协议、私有登录状态 | 中到大 |
| B1 | 千帆个人 Token Plan 与赠送/购买包 | D | 官方控制台协议、私有登录状态 | 中到大 |
| D1 | AGY CLI 原生会话删除 | D | T1 的根类型、跨文件恢复与原生锁 | 中到大 |
| W1 | Windows AGY 官方账号切换 | D | Windows 原生凭据样例与真机 | 大 |
| X1 | Antigravity ACP 多账号 API adapter | D | R1、受管上游与进程恢复协议 | 大 |

W1 和 X1 分开：ACP 使用官方 CLI 的独立原生运行目录，不依赖接管 Windows 的默认 AGY 登录。T3 的 `antigravity-acp` 只因被发现而具有读取能力，不能自动获得 D1 的删除能力。

## A：确定的正确性问题

### K1 — 共用 Kimi 原生引用校验

实现位置：`src/lib/provider-switch/kimi.js`，必要时提取 `kimi-model-references.js`；调用涉及普通 provider 编辑/删除/断开、官方账号删除/模型更新/恢复，以及原生 TOML 保存入口。保持 `kimi-accounts.js` 对官方凭据的独占管理。

先按实际 Kimi Code 2.x schema 确认 `secondary_model.default_model`、旧 `model` alias、`models` pool、`default_effort` 与 `[thinking]`；收集主默认、secondary 默认和 pool 成员引用，统一解析 model 的 capability / effort 及 overrides。未识别字段原样保留，未知官方模型不能填造 capability。

先校验完整拟写入文档，再进入现有 revision/private-file/原生写入事务。被 pool 使用的 alias 即使不是默认也禁止删除；仅改模型能力使已选 effort 失效时同样拒绝并指出字段。用户已有无关未知字段不应成为删除一切配置的理由。断开若会删除被引用的模型，也要保留配置并说明先修改池，不能留下悬空引用。

完成证据：普通删除、普通模型编辑、官方删除、官方更新、恢复、断开、block/inline/dotted pool、旧 model 字段、默认不在 pool、未知 alias、effort 不相容、外部 revision 变更的回归；失败时配置/credential 字节和默认选择不变。至少使用实际安装 Kimi 的离线配置校验或受控启动，证明成功保存的有效 pool 能被原生接受。

### Q1 — 共享模型时间线与可重试历史修正

实现位置：`src/lib/rollout.js`、建议新增 `qoder-runtime-models.js`，现有 `src/commands/sync.js` Qoder 国际/CN 分支和测试。

读取有限且完整的 JSONL 记录，按 native session ID 建配置事件时间线；只替换 usage 的 `auto` 占位。按 usage 时间选择当时的配置；显式模型优先，真正配置为 Auto 会撤销前一个具体模型，缺时间戳不猜。对同时间/跨文件事件使用明确的 native 顺序与稳定 tie-break，并固定测试，不因文件枚举顺序变化重分类。自定义 provider 前缀只剥离已知合法形状。

继续由已有 message contribution 账本撤回旧 model 桶贡献并追加新 model 桶快照，同时保持 tokens、conversation、项目贡献、缓存子集和其他来源不变。读失败/不完整扫描不能当成 usage 消失；写失败不提交 cursor。避免照搬上游同步读取整批文件的性能退化。现有队列分析共享该归属；将来的 Qoder 会话 reader 必须消费同一 helper，不另猜模型。

完成证据：国际/CN、同 session 换模型再换回 Auto、显式 assistant 模型、无日期、乱序/重复配置、子日志/复制记录、历史 auto → 具体模型、项目归属、读取/写入失败重试。使用临时 home 连续两次真实 sync；第二次不再修正，全部来源 token 总量保持不变。

### G1 — Provider Switch 发现按协议构建

实现位置：`src/lib/provider-switch/api.js`，可提取 `model-discovery.js`；`dashboard/src/lib/provider-switch-api.ts` 和 `provider-edit-dialog.jsx`。

请求增加明确 apiFormat；Gemini app 默认 native，Claude 的 Gemini Native 格式映射为同一协议。原生地址标准化 `/v1`、`/v1beta`，用 `x-goog-api-key` 请求 `/v1beta/models`，处理 `models/` 名称和有界分页。显式 modelsUrl/isFullUrl 与已有 compatible endpoint 的合同继续有效；每一页使用相同身份/协议，不把 `$ENV` 解析的 key 发往不同 origin。

现有全局 header 保护规则继续执行；内建 native key header 由协议构建器写入。协议、所选目录、endpoint、key、modelsUrl 和 headers 变化都取消旧结果。`400 API_KEY_INVALID` 通过有限错误解析映射为凭据错误，保留编辑器草稿；请求/错误不输出完整 key。

完成证据：真实路由下请求捕获证明路径/header/分页正确，OpenAI 回归不变；官方地址、relay native、显式 URL、跨 origin、空页、重复页 token、上限/超时、401/403/API_KEY_INVALID、协议改变时迟到结果的 Node/UI 测试。

### H1 — 全链路健康结果

实现位置：`src/lib/proxy/provider-health.js`、`src/lib/proxy/api.js`、`dashboard/src/lib/easy-providers.ts`、`upstreams-tab.jsx`，并查找所有 core/model check 的结果消费者。

兼容 `content.delta`/`step.delta` 和 `interaction.complete`/`interaction.completed`；完成状态按上游正式版合同处理，错误优先。结果增加 `budgetExhausted` 与 `budget-exhausted` 状态；`firstTokenLatencyMs` 只有观测到相应首 Token 才存在，不能由 responseLatency 补造。统一“可用、生成预算耗尽、失败/超时”的展示和批量汇总。

按固定源码的新预算与实际模型输出限制调整 probe 请求，不只把当前 `16` 改成任意大数。思考-only 预算耗尽带 token 证据；正常空完成、工具-only 和失败分别明确。保留四并发、时间/字节上限、代理路径、取消与 dispatcher 清理。

完成证据：通过真的本地 HTTP SSE replay 调用公共 API；事件跨 chunk、CRLF、多行 data、旧/新终态、嵌套步骤、HTTP 200 内错误、只思考/输出截断、挂起/取消/上限。UI 批量结果不得把 budget-exhausted 显示为绿色 healthy；行反馈保留模型身份，重试期间控制可用。

### M1 — 百分号 home 命令

实现位置：`src/lib/provider-switch/mcp-envrefs.js`；检查、Hub、原生 projection 的现有共用 resolver。

仅在 command/args 中统一 `%USERPROFILE%`、`$USERPROFILE`、`${USERPROFILE}`、`~\\`/`~/` 的 home 解析。普通 credential envref 不扩大为任意 Windows `%NAME%` 替换；磁盘上不写展开后的私密凭据。

完成证据：Windows/Unix 合成 home、空格/特殊字符路径、重复占位、未知变量、字面 dollar、检查/Hub/投影一致。保留原有环境变量优先级和未解析变量提示。

## B：成本、原生兼容与核心

### A1 / P1 — Native AGY 模型与两套价格

A1 提取共用的原生 generation usage/model reader，接入 `rollout.js` 的 `gen_metadata` 和 transcript reader 的既有 companion 路径。field-21 具体模型/tier 优先；generic Orchestrator 以 field-19 的 planner / worker 回退。只接受固定证据映射的 Carbon/Argon/Hydrogen 与 `g1-pro` alias，未知 native ID 保留；revision 包含 DB/WAL/SHM 和 transcript，不把整次会话压成一个模型。

P1 在 `src/lib/pricing/curated-overrides.json`、`matcher.js`、`index.js` 与五份 edge 的价格段加入已核实的 Hydrogen、Muse Wonder、Qwen4 Max，处理准确的 Cursor effort/native role/Gemini trial 变体。先记录官方价格页、获取时间、币种、每百万单位、cache 读写、context/tier、有效日期；无法证实的 SKU 保持 unpriced，明确标为等待价格证据。Carbon/Argon 原有事件日期边界和 Cyber Permissive 独立 SKU 不能被通用 alias 规则覆盖。

Proxy/CLI Sessions 的 models.dev 价格独立更新：同一份可证明的 lookup alias 规则可复用，但不把 analytics 静态价强行塞进 live models.dev store。精确 ID 优先、maker canonical 次之、已知 effort/trial 最后；请求路由 ID 不变。

完成证据：protobuf 字段/具体 tier/planner-worker/未知 model/multi-step/DB 锁与 WAL 的 fixture；历史 contribution 重算、旧 extractor 版本和失败重试；新价格 exact/alias/否定样例、标准/Fast/长 context/cache、11 月 30 日两侧、五份 edge 一致；缺价格保持 unknown。别名只改估价，usage 总量不增加。

### P2 — 一个请求成本入口覆盖所有消费者

实现位置：`src/lib/proxy/pricing.js`、`usage-details.js`、`usage-record.js`、`api.js`、`manual-balances.js` 的统计调用及 API / client 类型。

新增按规范化请求记录估价的共用入口，显式接收 `usageDetails.upstreamServiceTier`、实际响应模型、executor 和可信价格 revision。请求列表、详情、汇总、导出、统计与手动余额共用这个入口。保留 input/cache/reasoning 的语义和 accountingVersion v2 规则。

优先模型/供应商实际档位的完整价格；只在已证明该 SKU 为固定倍数时用倍率。未知档位成本返回 unknown/partial，不能静默按标准价充当完整金额；原始 requested fast 不足以判定收费档位。读取旧记录没有实际档位时保留原有估算及其证据水平。当前保留的历史按读取时价格重估，公开估算时间/revision；历史不足或未知成本让余额显示无法完整估算。每 Key 折扣另属此前的专项，不混进实际 Fast 档位。

完成证据：同 tokens 不同实际档位应按证据产生不同成本、requested/actual 冲突、unknown tier、精确 Fast SKU 不再二次乘、1h cache/长 context/reasoning 交集、别名与响应 model；列表/CSV/聚合/余额金额相同，价格更换时 cache 失效；未知成本与历史不足不可显示为零花费。

### C1 — Claude env 的有条件两阶段撤销

先以隔离 native home 和合成上游运行当前 Claude 版本，验证打开的会话如何重读 settings、哪些字段可用空串撤销、哪些只在启动生效。测试不使用用户实际 endpoint/key；不能用 `Object.assign` 模拟替代原生结果。

实现位置：`targets.js` 的投影计算、`api.js` 的切换事务，建议专用 `claude-env-retraction.js`。只有上一 provider 仍拥有且目标未定义的、经核实的字段短暂写空串；随后在原生文件锁内，匹配目录 scope、整文件 revision、投影记录和切换代次，再删除仍等于本次空串的字段。新切换、外部修改、恢复和进程退出撤销旧 cleanup。journal 使中途崩溃后的恢复可审阅；明确用户自己输入的空串不被扫除。

完成证据：打开的 native 会话确实改回目标 route；快速 A→B→官方、指定目录变更、用户编辑、cleanup 失败、重启恢复、多进程竞争、shell 原值和子进程环境；清理后配置与预期一致，旧定时器不会覆盖新 token/model。启动决定项明确提示重启，保留已有 provider 恢复 receipt。

### R1 — 先验证实际 8.0.76，再提交基线

实现位置：`core-version.txt`、两个插件的 `go.mod/go.sum`，必要的管理层 schema/error 适配，`scripts/acceptance/proxy-core-smoke.cjs` / `proxy-core-drain.cjs` 及新增 WS/continuity 验收。

下载当前平台的正式发布包至临时目录，核对 release asset digest，记录二进制 SHA 和工具链版本。用临时核心、本地确定性上游和独立 auth/config/queue 验收。

扩展现有 smoke 验收覆盖四协议 JSON/SSE、工具/结果、Gemini 原生 thinkingLevel、图片→Responses、Claude JSON Schema、signature-only zero-output、429 Retry-After 与 nested error/string/no-type/SSE event、WS 提交前重试与提交后不重复执行、Claude 绑定会话 owner 不可用、refresh 终止/退避；核对最终 8.0.76 配置默认值。

两个插件都按目标 SDK 和同一 Go 工具链重新构建，并在实际核心中加载。检查 `scheduler.continuity` 能力与回退行为：有界等待、取消、排除候选、会话归属、插件停用/卸载和配置重新加载。已有语义分类和目标调用各计一次，外层路由不额外计量。

完成证据：上述协议 fixture 逐项断言；ETag 拒绝 stale 写、RESP 唯一 request 数与 upstream 实际数相等、bucket 跨重启连续、默认 0 与配置的 drain，API stop/restart/manager 三种路径；`go test -race ./...`、两插件实际 ABI 与语义 smoke。这些通过后统一 pin/SDK；不默认启用文本替换、pool 策略或插件。

## C：常规新功能

### T1 — 发现/读取/统计共享 T3 根

新增 `antigravity-discovery.js`，返回带类型的根目录、scope、realpath、可读性和扫描完整性；接入 `sync.js`、`status.js`、`rollout.js`、`session-sources.js`。原生 Gemini 安装、AiTool 启动配置和 T3 profiles 共用目录清单，尊重 `TOKENTRACKER_T3_HOME` 及现有 WSL opt-in。

固定深度仅扫描 T3 的 `userdata/providers/antigravity/<profile>/antigravity-acp`；物理别名保留已有 cursor 拼写，读取失败保护旧贡献。aggregate analytics 经现有队列获得 T3 用量，CLI Sessions 能列出/read/root-clamp 这些记录；新增标题、companion、缓存 revision 与 FTS 也使用同一根验证。status 不触发网络、登录或启动休眠 WSL。

完成证据：多 profile/override/native 重复/符号链接/失效或冷 WSL/历史目录失联/恢复、同 session 复制、路径越界与 metadata 延迟写；连续 sync 不重计，列表/读取/统计发现一致。T3 ACP roots 维持只读，不能因 D1 完成自动开放删除。

### S1 — 多 forge 仓库 adapter

建议新增 `skill-repository.js` 和仓库托管适配器，以 `{forge, host, namespace, repository, ref, directory, commit}` 定义来源，host 包含端口。裸 `owner/name` 继续表示 GitHub；完整 HTTPS URL 显式解析 GitLab 多级 group、Gitea/Forgejo/Codeberg 及 branch/path。协议由明确的托管类型决定。一次发现或更新先解析不可变 commit，tree、content、readme 均使用同一 commit。

扩展 `skills-manager.js` 的 repo normalization、discovery、install、checkUpdates、updateSkills、activity/cache，并检查 `external-skill-origin.js`、共享 Skill 交接、备份/import 和 dashboard `SkillsPage.jsx`/API。持久旧 GitHub 字段向后兼容；既有安装 id 和 targets 不重命名，新 repo/cache/冲突身份包含 forge+host，不跨站覆盖同 owner/name。现有外部来源 receipt 只能为它实际证明的来源背书，不能自动把未知 forge 变成 verified。

公开 HTTPS 是首版合同；请求凭据按 origin 隔离，GitHub token 不复用至别站。维持现有大小/条目/超时/下载暂存/旧 copy 恢复和提交时重新读取 registry，支持 subdir/root skills 和路径含 ref 斜杠，禁自动执行包脚本。Role import 后续可复用 adapter，本项不把现有 GitHub 角色导入也悄悄改成任意源。

完成证据：GitHub、GitLab、Gitea、Forgejo 的本地 HTTP 样例服务或注入 transport，以及各托管类型的一次公开远端小仓库读取；自建端口、多级 namespace/ref/subpath、tree 分页、同名不同 host 并存、旧 registry 迁移、发现/安装/readme/更新/恢复/targets/外部来源变更、中断恢复。Provider Switch 共享 Skill 投影和原生运行目录保留回归。

### K2 — 原生 runtime 选项 UI

建议 `kimi-options.js` + revision 化 `/api/provider-switch/kimi/runtime-options`（拟新增）和 `provider-kimi-options.jsx`。写入原生 `[thinking]` 与 `[secondary_model]`，不当作某一 provider 的 preset 字段。读写都经过 K1 验证及现有 scope/private transaction。

Kimi app 页先显示当前主模型与继承/关闭/具体 effort，secondary 区显示继承主模型或显式 default、pool 逐项 alias+用途、可用 default effort 交集。允许修改尚未分发的草稿，保存时一次投影完整有效配置；关闭 thinking 保留原 effort 以便重新开启，恢复继承清理仅所属字段。JSON/TOML 原生编辑与新控件同 revision，冲突保留草稿。

完成证据：实际原生 config load、官方/第三方 alias、always-thinking / off、override/default effort、pool 增加/删除/换默认、继承/reset、外部编辑和配置环境变更；键盘、窄屏、空 pool/不相容理由、保存/撤销/失败状态全部可操作。

### A2 / U1 / U2 — 原生性能、供应商排行和固定任务

A2 在 A1 共用 reader 读取 native step 起始/首内容/完成时间，以 native response ID 和 step 顺序归并跨 step 输出。字段缺失、倒序、失败/取消不制造速度样本；walltime/active_ms 继续独立。增加会话级性能 consumer 时明确注册 AGY scanner、sidecar 缓存版本与来源能力；已有 queue 成本和 transcript 读取使用同 usage/model 语义。原生只有可证明 account/provider 时才附归属，否则不混入 proxy 按供应商排行。

U1 新增 bounded `provider-performance.js` 聚合，在 Proxy Requests 既有页面增加“模型/供应商性能”面板。key 使用稳定 runtime 来源 hash+model，展示 native remarks 而非 credential。中位 TTFT、解码 TPS、足够输出样本数、尝试/失败/响应模型差异分别展示；沿用请求日期/模型/上游过滤，范围未覆盖全部历史时显示范围。不保留请求正文。有效速度样本至少 100 输出 tokens 且有实际 timing，零/短输出、取消和失败不参与中位速度。

U2 增加 authenticated 显式“固定任务检查”API/面板，使用既有 core 经过所选确切 native group/key/model，不允许自动 failover 到别家后仍计为被测供应商。固定数列/算术/两个工具选择，展示每次结果、样本次数、TTFT/TPS、请求与响应 model、实际服务 upstream、成本未知状态。用户操作前可见调用数与可能产生的费用；结果是观察值，不给“模型真假”结论。临时任务可取消，页面离开/scope 改变不丢后台状态或误把旧结果显示在新供应商；完结结果保存有限的测试事实，analytics 仍仅 usage metadata。

完成证据：AGY 原生固定 timing 样例/跨 step/retry/WAL；聚合中位数与范围/热缓存/长历史界限、缺 source 的分组；U2 真正核心的固定答案/工具往返、超时/取消/错误/排队/返回 model 不同、准确选 key、调用计量一次。页面列表与逐次详情的失败数一致，短样本不会排成最快。

### L1 — Command 库

建议 `provider-switch/commands.js` 存 scope 内的命令 SSOT，`command-adapters.js` 明确各客户端路径、格式、placeholder/frontmatter；扩展现有 library 区域与备份清单，沿用库的预览、应用与恢复流程。

支持本地新建、从客户端已存在命令显式发现、全文预览、选择导入、分发、停用和恢复。先完成 Claude commands / Pi prompts 及固定源码证明的客户端 adapter，逐客户端记录可用能力；没有对应 native 命令目录的客户端明确不支持，不能把 command 写成全局 AGENTS。导入仅改变本地库，targets 默认空；不改用户原命令，名称/路径冲突显示可改名或保留原文。正文、参数约定与 native 字段保真；未知 frontmatter 不丢弃。

完成证据：真实 adapter 目录/原生发现、参数 placeholder、嵌套命令/同名冲突/用户修改/源变更、preview 过期、启用/停用/重同步/部分失败完整恢复、scope 与备份往返；导入不自动分发或执行命令。

### O1 — Ollama Cloud

扩展 `provider-switch/quota.js` 与 `plan-quota.js`，用量上限和供应商额度共用 `ollama.com/api/balance` 解析器，使用当前条目的 key。只识别正式云 host 及用户明确的云账号；localhost、相似域名和路径中的域名不识别为套餐。解析原生 included/remaining、窗口与重置时间，区分按量无套餐、零剩余、无效 key、暂停与未知状态。

完成证据：数据结构样例和一次真实只读云 query、各窗口与重置、key/environment 切换使 cache/在途请求失效、HTTP 状态、无套餐、缺字段不变 0、本地与相似域名反例；统一额度 UI 及显式 opt-in。

## D：专项功能，分别验收

### Q2 / B1 — 控制台 Token Plan

建议独立 `qianwen-plan.js`、`qianfan-plan.js` 和私有控制台账号 store/API，复用 quota 展示和 scope 锁。用户显式输入/授权登录状态；不扫描浏览器 cookie，模型调用 key 和控制台凭据分开。先核实固定 issuer/endpoint、分页、账号身份、grant/reset/expiry 与刷新合同；缺官方能力不以猜测数值替代。

Qwen 平台 quota 按其实际套餐字段；千帆分别呈现月配额、赠送包和购买包，有效期/剩余/赠送购买归属不能相加成错误“月剩余”。控制台凭据更新与 logout 撤销 cache/在途请求，失效保留最近一次有效结果但明确过期，status 只读本地状态。与原来 Alibaba AK 方案分开，不能自动转用 RAM key。

完成证据：解析 fixtures+各平台真实只读 query、account 切换、expiry/401/refresh、zero/missing、多额度包/overlap、时区/reset、缓存与 logout；私有文件权限、根目录约束和导出 redaction。不得把真实登录/余额编造成合成验收已通过。

### D1 — AGY CLI 删除的原生事务

实现位置：`session-operations.js` capability/preview/delete、`session-sources.js` 根类型，建议 `agy-session-delete.js` + 有界平台原生锁辅助模块。Node 锁文件不能替代 agy 对 presence 文件的原生 OS advisory 锁；先确认 Unix/Windows 能取得相同锁语义。开发在 temp 原生测试目录进行。

只开放固定 schema 的 `antigravity-cli/brain/<id>` 完整 session；IDE、T3 ACP、纯索引、未知 schema 继续提供原生删除原因。preview 检查 transcript、`jetbox_summaries_proto.pb`、`conversation_summaries.db`、conversationsDB 及 WAL/SHM、annotations 与 presence，确认原生身份/revision；真正删除前重取锁重验。以原生 key 过滤二进制索引和 SQL，不按文本包含删除父 id。

跨 SQL 与文件先持久化 private 恢复 manifest 和可恢复副本，再提交删除；任何阶段失败能恢复原索引/summary/文件，恢复失败保留 journal 可显式处理。presence 锁贯穿操作，Windows 关闭句柄之后才删锁文件。删除历史不撤回 analytics buckets，batch 逐项报告。

完成证据：被 agy 打开的 session 拒绝、未知 index/新 revision/路径越界拒绝且零改动；成功后重开 agy 不会复活；父 id 被其他 summary 引用不误删、两会话/批量隔离、DB/WAL 与二进制索引更新、多阶段故障注入及 recovery、三平台锁能力实际验证后逐平台开放。

### W1 — Windows 默认 AGY 登录管理

按 `agy-accounts.js` 的现有账号管理合同提取平台凭据适配器，读取与写入 Windows 正式凭据后端，使用该版本的原生加密和存储接口。默认登录切换仍需原生锁、身份指纹和恢复记录；额度查询、刷新和保存账号的删除不切换当前登录。

完成证据：Windows 原生安装发现、credential 读取/写入/回滚、并发客户端 edit、expired/非默认账号、refresh 失败不污染 current、未知 email 明确 capture、当前账号不变的 quota 与 delete、重启与崩溃恢复；macOS 既有回归。平台缺已验证的凭据 backend 时明确不支持，直到该平台证据补齐，不把这等同于 W1 整体完成。

### X1 — 官方 ACP 作为可选 API 上游

建议在 `proxy/extensions/acp/` 新增账号、RPC、工具传输、推理适配器和生命周期模块，复用 `managed-upstream.js` 的 ETag 写入记录及现有私有设置。公开接入经核心的 Chat/Responses，独立 loopback 适配器受随机 token 保护；管理 API 要求本地鉴权。

明确四个实现里程碑，全部属于 X1：

1. **账号与官方 RPC**：按显式 CLI 路径/PATH 解析，独立原生运行目录，不复制默认凭据；官方 login/logout/模型目录/set_model/cancel，argv 直接 spawn，剥离会回环的 endpoint / key 覆盖，沿用户网络 proxy。labels 和可证明 email 只存 metadata；超时结束所启动的进程，不因为 progress 延长预算。
2. **文本/SSE 经真实核心**：创建受管 `aitool-antigravity-acp` group 和 `acp/<nativeid>` model，通过官方系统指令追加能力单独传入 system/developer。历史文本按上游正式版合同处理；新的普通轮次创建新会话。请求、响应与展开后的历史遵守 1 MiB 上限，缺系统指令追加能力返回 update-required；说明未应用的参数。
3. **客户端工具往返**：内部鉴权的 MCP 适配器向官方 ACP 交付客户端工具。等待中的工具调用保留 CLI 执行和 account/model/tools/历史的语义摘要；工具结果延续同一次执行，已完成 ID 不重投。最多保留 16 个等待中的调用，10 分钟到期；普通原生操作并发上限为一，占用时返回 429，工具等待释放操作槽位但保留自身进程。验收批量与函数调用的身份校验和取消。
4. **显式启停与完整管理 UI**：默认关闭，登录、刷新和换账号不能开启 API。关闭先原子持久化关闭意图，再取消等待中的调用、关闭 listener 和所启动的进程，最后移除受管 group；清理失败仍保持关闭。启动与恢复检查同一代次的开关意图，旧启动不能覆盖新关闭。原生账号切换清理等待中的调用并刷新模型；重启、断线和无账号时仍能关闭。所有桌面/serve 退出路径加入所启动进程的清理。

首版兼容合同取最终 Easy 正式源码：文本 Chat/SSE 及经核心转换的 Responses、auto/none 空 tools、客户端声明的函数工具；有 capability 时传官方系统指令追加。images、strict / required / named 工具选择、结构化输出、Responses compact、service_tier 及尚未验证的 Codex WS 不宣称支持；真实不支持的请求返回可理解错误。有效采样与 token 上限参数仅兼容接收且明确未应用，不谎称强制生效。

usage 只采官方报告的字段；官方不给精确 usage 时记录 unknown，不能捏造 tokens。核心外层 usage 与 adapter/native 日志按可证明请求身份标记来源，避免一条调用双计；未有共享身份时明确统计来源边界，不能凭 loopback 丢原生历史。

完成证据：固定模拟 ACP 子进程与实际 8.0.76 核心、Chat/Responses JSON/SSE、系统指令追加、工具调用和结果、重复 ID、身份冲突、并发与到期、参数验证、客户端取消、静默或持续输出进度的挂起、账号切换、开关与启动竞态、受管 group 的 ETag 外部编辑与结果不确定的写入、重启和所启动进程的 PID 清理、默认账号目录字节保持不变。至少取得本机平台的官方 CLI 探测与工具往返证据；其他平台逐项记录验证。

## 界面规划与共用状态

按 [PRODUCT.md](../PRODUCT.md)、[DESIGN.md](../DESIGN.md) 和 Impeccable 规划流程使用 **Operate** 模式：现有本地管理页面、TokenTracker 视觉、系统字体、共享 Button/Select/ConfirmModal；不重做导航或设计系统。人群是已使用多 CLI/relay 的开发者；主要任务是明确配置、确认来源与结果、可撤销地保存。每个功能先把主操作、成功证据和错误恢复放在同一个任务区域。

| 界面 | 操作顺序与布局 |
| --- | --- |
| Kimi 配置 | 当前主模型/思考 → 展开 secondary 默认与 pool → 检查不相容项 → 保存/撤销；scope 切换保护全体 draft |
| Gemini 模型/健康 | 现有模型发现按钮和健康 dialog；协议来自配置，错误原地显示；预算耗尽给明确非绿色状态 |
| Skill 仓库 | URL → 识别/选择 forge → branch/subdir → discover → inspect → install；来源 host 可见，同名站点并存 |
| 性能与固定检查 | Requests 范围/模型筛选 → 供应商比较 → 单供应商样本与固定检查 → 逐次结果；手机显示 supplier/model/TTFT/TPS/样本数，次要详情展开 |
| Commands | 已有 library 的独立命令区 → 新建/发现 → 全文预览 → 本地导入 → 分发预览/确认 → 恢复 |
| Quota | 已有供应商/用量上限卡片显示窗口、剩余与重置时间；控制台登录与模型 key 分别标注，区分未知、过期和额度包 |
| ACP | Upstreams 现有可选接入区：CLI 与账号 → 显式登录与刷新 → 模型测试 → 显式启动与关闭 API；starting/waiting/running/off 与可关闭状态独立 |
| 原生删除/Windows 账号 | 复用 session 确认 dialog 与账号中心；原生占用或冲突理由就近展示，不让错误关闭草稿或误报成功 |

共用状态必须覆盖 empty / loading / ready / dirty / saving / success / error / conflict / timeout / canceled / unavailable；账号型功能再覆盖 signed-out / expired / refreshing，后台型功能再覆盖 starting / waiting / stopping / recovery-required。外部 revision/conflict 保留 draft，只显式 reload 才丢弃；双击同步锁保证一次 mutation。

边界数据：模型/命令/仓库长名与长 endpoint，0/1/多行、近原生上限列表、大 pool 与无兼容 effort，quota missing/zero/expired、多窗口多 pack，固定检查部分成功和长错误。大型列表有界读取/分页，核心字段在 360–430px 无需横向滚动；控制≥40px、焦点可见、menu/dialog 不越界，键盘/触屏/减少动态效果偏好明确。

所有新增文案经 `copy.csv` 及 zh/zh-TW 完整本地化；正文对比、placeholder 与 disabled 说明使用既有 tokens。每个阶段 UI 完成后，用构建后的 dashboard 和隔离 API/原生测试目录验证 1440 桌面/390 手机、简中/繁中、明/暗的八种组合，保存 loading/conflict/retry/success/keyboard 关键证据。UI 实施阶段再读 craft floor，完成渲染检查、机械检测和适用的独立复核。

## 迁移、恢复与共用合同

| 变更 | 必须保留的合同 |
| --- | --- |
| 统计模型/价格/timing | usage 数量不凭空变化；现有贡献账本追加 corrections；旧 sidecar / extractor 版本仅在派生结果变化时更新，失败 cursor 不 commit |
| Native config | 正确配置环境根目录、revision、原生锁、symlink 策略、私有凭据、写入前备份；非受管字段/外部 edit 保留 |
| Skill forge schema | 旧 GitHub registry/id/targets/notes 可读，host 碰撞不覆盖；暂存替换、runtime 目录、receipt 和全量恢复完整 |
| 新 SSOT/账号/命令 | scope 内版本化私有文件；备份 import 验证 source 和含义，不把 destination 机器路径或 login 自动投影 |
| Extension/core lifecycle | ETag 预写记录；结果不确定的写入可恢复；默认关闭与新关闭意图优先；所启动的进程只清理本次实例 |
| History deletion | 原生身份、revision 和 presence 锁；跨文件恢复；其原生历史与 analytics buckets 独立 |

身份和内容不混进 telemetry：账号 keys/tokens、命令 prompt、transcript、工具参数仅在授权本地功能内；cloud 默认关闭的门控不变。日志只保留操作阶段、有限错误和 usage metadata；核心继续作为外部进程。普通 web/本机开发验证不修改真实账号、生产 history、用户已装 binary。

## 测试、提交与完成证据

每包先扩展相关既有回归，新增测试只覆盖有意义的合同/故障，不用镜像实现的机械断言。优先复用 `provider-switch-kimi.test.js`、`kimi-review-regressions.test.js`、`qoder-new-parser.test.js`、`provider-switch-quota.test.js`、`proxy-provider-health-proxy.test.js`、`proxy-pricing.test.js`、`edge-pricing-parity.test.js`、`skills-manager.test.js`、`shared-skills.test.js`、`cli-sessions-review-regressions.test.js` 和相关 Dashboard 测试；新增接口/reader 的测试以新文件补齐。

各阶段收尾使用 Node 24 跑：

```sh
npm test
npm --prefix dashboard test
npm --prefix dashboard run typecheck
npm run validate:copy
npm run validate:locale
npm run validate:ui-hardcode
npm run validate:guardrails
npm run dashboard:build
git diff --check
```

不改 dashboard 的包只跑适用检查；同阶段验证通过后，只有新改动或未解决问题才重跑。同 migration 包两轮 sync、core/plugin/native 专项不能由全量 unit 绿色替代。

R1 实际核心/插件命令接收绝对临时二进制路径，准备任务专用变量 `AITOOL_TEST_CORE`、`AITOOL_TEST_SEMANTIC_LIBRARY` 和 `AITOOL_TEST_WEEKLY_LIBRARY`：

```sh
node scripts/acceptance/proxy-core-smoke.cjs "$AITOOL_TEST_CORE"
node scripts/acceptance/proxy-core-drain.cjs "$AITOOL_TEST_CORE" stop
node scripts/acceptance/proxy-core-drain.cjs "$AITOOL_TEST_CORE" restart
node scripts/acceptance/proxy-core-drain.cjs "$AITOOL_TEST_CORE" manager
(cd plugins/semantic-router && bash build.sh)
(cd plugins/semantic-router && CPA_CORE="$AITOOL_TEST_CORE" CPA_PLUGIN="$AITOOL_TEST_SEMANTIC_LIBRARY" python3 smoke_test.py)
(cd plugins/weekly-reset-priority && go test -race ./... && bash build.sh)
(cd plugins/weekly-reset-priority && WEEKLY_CORE="$AITOOL_TEST_CORE" WEEKLY_PLUGIN="$AITOOL_TEST_WEEKLY_LIBRARY" go test -count=1 ./integration -run TestActualCoreABI -v)
```

`build.sh` 产物位置按实际 build 输出设置变量。semantic-router 的 `build.sh` 已含 `go test -race ./...`，执行构建时取得这项证据即可；实际核心 ABI 验收用 `-count=1` 强制运行。新增 WS/continuity/ACP 验收脚本在相应包实现时提交并给出命令。实际平台验收缺证据时该工作包保持待验收，其他独立项继续推进。

每包验收记录至少含 Git SHA、native/core 版本、fixtures/实际请求、断言与测试输出、scope/恢复验证、UI 关键截图及实机限制。最后新增 `docs/upstream-integration-2026-11-18.md`，更新 `CLAUDE.md`/模块指南/PRODUCT 能力事实和 docs 索引；原有评估保留其当时结论，不把历史测试结果改为新结果。截图仍留本地 `.impeccable/review/`。

实施完成逐项勾选：

- [x] A：K1、Q1、G1、H1、M1 均有合同证据（实机与复核范围见 implementation 记录）。
- [x] B：A1、P1、P2、C1、R1 均通过对应适用 fixture、原生、核心和价格验收；平台/能力限制见 implementation 记录。
- [x] C：T1、S1、K2、A2、U1、U2、L1、O1 均完成 API、UI、迁移与恢复；O1 真实云账号验收单独待办。
- [ ] D：Q2、B1、D1、W1、X1 分别有原生/平台与启停证据。
- [x] 全量适用校验、UI/文档复核、integration 记录与普通 dev 提交完成；原生/真实账号待验收保持独立。

之前的 WorkBuddy 原生账号/models.json、每 Key 倍率、Alibaba RAM 额度、MCP 多账号/本机覆盖仍保留原评估中的独立候选；已实现的 Skill 暂存更新、Command Code 路径边界、FTS、项目分发、Codex profile / context 不重复移植。上游发布、npm/Homebrew、共享云部署不属于个人 fork 的实施路径。

## 本次规划的完成审计

- [x] 当前 repo 基线、固定证据与原有评估核对；差距探针在当前代码重跑。
- [x] 七项修复/兼容、十一项功能与 ACP 都有对应工作包，无遗漏。
- [x] 各项实现位置、状态/API/UI、依赖、数据迁移/恢复、完成证据与 native 限制明确。
- [x] 优先顺序、实施测试命令、普通 dev 提交和文档交付已定义。
- [x] 续接收尾：23 个工作包的覆盖、依赖、文档链接、npm scripts 与核心/插件命令核对通过；修正插件路径、ABI 缓存和八种界面验收组合。

规划收尾当时只更新实施计划与文档索引，执行文档结构、链接、命令语法和 diff 检查，未重跑运行时测试。后续各包的实现与新运行时证据分别保存在实施记录；不改写原评估的历史测试结果。

## 实施续接的验收边界

所有 23 个工作包的代码已实现；D 包的原生/平台清单仍保持未勾选，原因是用户没有真实云账号和 Windows 实机。O1/Q2/B1 真实账号只读额度、W1 Windows 默认凭据/原生并发/重启/崩溃、D1 非 Linux 删除与 X1 真实 OAuth/非 Linux 隔离均未通过实机验收。可用平台与可运行隔离证据见实施记录，合成 fixtures 不替代这些待验收项。X1 的界面修正评分、独立文档比对及普通提交收尾完成，仍不取消此平台边界。
