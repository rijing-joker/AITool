# Antigravity ACP 可选 API 上游

入口是 **AI 代理 → 上游 → Antigravity ACP 接入**。安装官方 CLI 后，可填写绝对可执行文件路径，或留空从 PATH 查找 `agy` / `antigravity`。创建账号目录、显式登录或刷新原生模型，再明确开启 API。登录和模型刷新不会把关闭状态改成开启；登出会先关闭该账号的 API。文本检查使用已有代理客户端 Key，经过核心发送一次 `Reply with OK.`，可能产生实际调用费用。结果独立显示模型、完成时间和该次检查的用量状态；后续推理失败或用量未知不改变旧检查的出处，只有可验证的响应 receipt 才能认定检查用量精确。

## 隔离与平台

账号元数据位于 `~/.aitool/proxy/antigravity-acp/state.json`，不复制默认凭据。每个随机账号 ID 有独立 `.gemini`、workspace 和 Linux `.config`；目录 0700、元数据 0600，拒绝路径重定向、无效字段和超过 1 MiB / 32 账号的状态。读取只返回本地状态，不探测 CLI、登录或访问网络。模型和身份只能来自可证明的原生结果；身份未知时显示用户标签。

官方 CLI 由独立进程组直接运行，argv 为 `acp --gemini-dir <profile/.gemini> --app-data-dir antigravity-cli --disable-telemetry --include-default-customizations=false`。剥离继承的 Gemini/Google/Vertex/Core 推理凭据和路由覆盖，保留用户网络代理。Linux 1.5.14 还从 `UserConfigDir` 读取 credential-user-scope，必须同时使用账号自己的 `XDG_CONFIG_HOME`；仅指定 gemini-dir 不足以证明隔离。不会改写 HOME。

目前只开放已取得目录/进程隔离证据的 **Linux**。macOS、Windows 的 native OAuth/keyring 隔离尚未验收，启动保持不可用。Linux 官方 CLI 的合成 API-key 推理和路径探测不替代真实 Google OAuth 验收。此接入与 [默认 AGY 登录管理](agy-accounts.md) 独立。

## 请求合同

API 通过受随机 token 保护的独立 loopback listener 接入受管组 `aitool-antigravity-acp`，客户端仍使用核心端口和自己的 AiTool Key，模型名为 `acp/<nativeid>`。管理接口 `GET/POST /api/proxy/antigravity-acp` 均要求本地鉴权并返回 no-store；适配器 Key 不出现在状态/API 响应中。

| 请求 | 首版行为 |
| --- | --- |
| Chat / Responses 文本 JSON、SSE | 经实际 8.0.76 核心转换验收；system/developer 使用官方追加能力单独传入 |
| 客户端声明的 function tools | 私有 stdio MCP 交付，保留原名；等待结果后续接同一次原生执行 |
| `auto` / `none`、空 tools | 支持；`none` 不交付客户端工具 |
| 有效 temperature/top_p/token 上限 | 兼容接收，原生 CLI **不应用**；界面明确说明，适配器记录未应用字段 |
| 图片、strict、required/named 工具、结构化输出、service_tier | 拒绝，不宣称支持 |
| Responses compact、Codex WebSocket | 未提供兼容合同 |

适配器与展开后的文本历史/响应分别受 1 MiB 上限约束。无官方系统指令追加能力时要求更新 CLI。内部未应用参数响应头可能被核心默认头策略过滤，不自动修改全局 passthrough 设置，也不承诺公共端点会转发该头。

普通原生操作同时最多一个，占用时返回 429。工具等待释放普通槽位但保留自己的 CLI；全局最多 16 个待结果调用，十分钟到期。续接核对账号、开关代次、模型、工具声明及历史语义，等价文本分片/JSON 参数格式可接受，已完成 ID、重复结果或不同历史被拒绝。长工具名使用内部短别名，返回客户端时恢复原名；原生权限只准许声明的工具。

### 原生 HTTP Responses

CLIProxyAPI 8.1.37 可加载[可选 ACP Responses 插件](../plugins/acp-responses/README.md)。安装并启用后，`POST /v1/responses` 上的 `acp/*` 走原生 Responses 契约，支持 JSON、SSE、声明的函数工具和 `previous_response_id` 文本或工具续接。发起和续接使用同一个 AiTool 客户端 Key。活跃上下文保留在进程内，受账号、模型、指令、工具和到期时间约束。Codex 客户端使用 `wire_api = "responses"` 和 `supports_websockets = false`。

核心原生插件的 RESP 事件通过入站追踪 ID 关联私有 ACP 用量凭据。Chat 兼容路由沿用响应 ID。只汇总能匹配精确原生用量的成功事件，工具等待仍显示用量未知。

## 关闭与恢复

关闭首先通过锁和原子私有文件持久化独立关闭意图，再取消调用、关闭 listener/所启动的进程，最后移除受管组。较旧启动不能覆盖较新关闭，即使主元数据被恢复成旧的 enabled 状态也保持关闭。元数据损坏时仍可关闭；修复元数据后只有明确开启才能清除关闭意图。

刷新、重新登录、CLI/账号选择会暂停原有 API 并撤销待结果调用。已经开启的状态在成功刷新后才能恢复 listener；失败显示恢复状态。受管组写入使用 ETag 和写前凭据记录；写入结果不确定时保留记录供恢复，外部编辑会阻止覆盖/删除，API 仍关闭。核心重启/停止及 serve 退出均清理本次拥有的进程。IPC 父进程死亡或原生主进程提前退出时，worker 清理其工具助手进程组。

## 用量与原生日志

只使用官方 usage，不估算缺失值。Linux 1.5.14 的 uncached input、cache read/write、output 合成总量；output 已包含 thoughtTokens，思考 tokens 只作信息子集，不再相加。工具等待响应和缺精确 usage 的响应仍保留请求记录，标为 unknown，不进入 token buckets。

私有响应 receipt 将核心记录关联到实际 ACP response/execution/native UUID。签名原生标记只排除已证明归属的 generation 水位；pending 不推进 cursor，unknown 不授权丢弃原生用量。后续独立原生 generation 仍可计量。原生 transcript/性能保留自身指标并附来源身份，不要求本地 prompt 估计与官方 usage 相等。AiTool ACP 根在 CLI 会话页只读，不提供 resume 或原生删除。

## 验证

固定参考是 EasyCLIProxyAPI v0.3.110 的 `2a00436913c3d38e10f99b32b82f2f0f08767f2d`，ACP 协议惯例保留 [MIT notice](../src/lib/proxy/extensions/acp/LICENSE.easy)。官方 Linux CLI 1.5.14 与实际核心 8.0.76 在隔离目录和 loopback Google 响应中完成文本/工具 JSON/SSE 往返；12 请求对应 8 执行，4 个等待响应 unknown，8 个精确 usage 响应共 300 tokens。8 个原生日志两轮 sync 未重复计量，默认凭据/配置文件字节保持不变。没有真实 OAuth、云账单、其他平台或屏幕阅读器验收。

复现需要显式提供隔离验证用的官方二进制路径：

```sh
node --test test/antigravity-acp*.test.js
node scripts/acceptance/antigravity-acp-core.cjs /absolute/path/to/cli-proxy-api
node scripts/acceptance/antigravity-acp-core.cjs /absolute/path/to/cli-proxy-api /absolute/path/to/antigravity
npm run dashboard:build
node scripts/acceptance/antigravity-acp-ui.mjs /absolute/path/to/cli-proxy-api
```

核心验收脚本核对固定 8.0.76 SHA-256。浏览器脚本使用构建后的 Dashboard、实际鉴权 handlers、真实核心和真实 stdio 子进程，全部账号与响应为合成数据。逐阶段结果、最终界面矩阵、独立复核和待验收项见 [实施记录](upstream-integration-2026-11-18.md)。影像与指纹保留本地 `.impeccable/review/20261118/antigravity-acp/`，不进入代码提交。

使用固定的 Linux x64 或 macOS arm64 8.1.37 核心和对应平台编译的插件（macOS 使用 .dylib）可单独复验原生 HTTP 路由。验收脚本使用合成 ACP 子进程，覆盖真实核心鉴权、文本和工具往返、SSE、不同 Key 的隔离与 RESP 用量入账。

```sh
node scripts/acceptance/antigravity-acp-core.cjs /absolute/path/to/cli-proxy-api --responses-relay /absolute/path/to/aitool-acp-responses.so
```

最终 Dashboard 验收覆盖 23 状态、184 张简/繁 × 明/暗 × 1440/390 截图，360 次已鉴权本地请求、64 个实际 stdio 子进程、零浏览器运行时错误。最终全量后端 5,257 通过/12 条件跳过，前端 183 文件/1,359 项通过，类型、本地化及构建通过。初次完整独立复核的三项发现经集中修正后由新独立上下文全部评分为 resolved / ship；此评分仅覆盖三项修正，原评分上下文停滞后的替代已在实施记录披露。独立文档比对完成，原设计系统与平台门禁保持。
