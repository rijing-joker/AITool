# EasyCLIProxyAPI 增量融合评估 — 2026-11-05

**建议先修代理配置路径、补 OpenCode 附件声明和路由校验，再补 Z.ai 额度与多账号紧凑视图。** MCP/Skills 适合补筛选、导出和文件阅读；现有账号标签、连接池、路由阶梯、Codex 模型排序不需要重新实现。

本轮是源码对照和融合建议，只新增本文。没有修改业务代码、安装核心、启用插件或访问真实账号。

## 对照快照

北京时间 2026-11-05 00:52–00:59 查询 GitHub，并下载固定 SHA 的源码阅读。AiTool 对照提交为 `da7af0d7d4a71c6e40ec6af6334055eba6a26d70`，已包括 [11 月 3 日融合](upstream-integration-2026-11-03.md) 及 11 月 4 日续接验收。

| 项目 | 上次融合起点 | 本次固定快照 |
| --- | --- | --- |
| [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI) | v0.3.68 / `68bfd04102c5171218214ae2440a7a02c5726fb2` | 正式版 [v0.3.73](https://github.com/router-for-me/EasyCLIProxyAPI/releases/tag/v0.3.73) / `e6b202b459df6875636eed16f5b13edeb38df324`；主线 `feaa0547b4d91dcc282371fd9071225b0a051c5b` |
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | v8.0.53 / `01b24f1f95dc9b309765212c52b25b25e005ff01` | 正式版 [v8.0.54](https://github.com/router-for-me/CLIProxyAPI/releases/tag/v8.0.54)，本次主线 `78a9cc9aaa8ae90a66300d9cbddfe7c894307622` |

Easy 相对融合起点有 **154 个提交 / 200 个变更文件**，其中 **81 个提交在 v0.3.73 之后才进入主线**。计数包括合并、发布、文档和后合入的旧分支，不代表 154 个新功能。下文区分正式版和主线新增项，不能把主线功能全部称为 v0.3.73 已发布功能。

## 第一批：兼容性和操作可靠性

### 1. 代理设置按 v8 原生路径读写，并补必要字段（高优先级，中等）

来源：Easy 主线 [`387159e7`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/387159e7a20baace8f069673aee45bcfff2ed6b9) 的设置补全；同时直接核对 CLIProxyAPI 的 `internal/config/config_v8.go`、`sdk_config.go`。

本地 [proxy/api.js](../src/lib/proxy/api.js) 的 `readFields()` 从 `/v8/management/config.yaml` 取原生配置，却仍以部分旧路径读取/保存。对应设置在原生路径中存在时，当前读取会得到 `undefined`，界面再采用默认值。

| 当前字段路径 | v8 原生字段路径 |
| --- | --- |
| `proxy-url` | `requests.proxy-url` |
| `routing.retry.streaming-bootstrap-retries` | `requests.streaming.bootstrap-retries` |
| `debug` | `observability.logs.debug` |
| `logging-to-file` | `observability.logs.logging-to-file` |

建议先贯通后端字段白名单、前端加载/草稿/保存与回读。兼容旧数据时原生值优先，不能以界面默认值覆盖原生已有设置。保存继续使用 ETag/If-Match，冲突保留草稿。

再按用途补小批控件：

- 首 token 前 SSE 保活、流式保活间隔、上游 TLS 握手超时。
- 瞬时错误冷却秒数、冷却状态持久化、子代理会话亲和。
- Codex 搜索结果缓存的显式开关、有效期与条目上限。
- 核心入站请求体限制、核心响应压缩。这与 AiTool dashboard 已有 gzip/br 响应压缩是不同服务。

不建议一次照搬所有服务端字段或默认打开 mDNS/远程管理。AiTool 现有 loopback 地址和管理密钥约束继续成立。参数默认值以核心实际行为为准：Easy 模板与核心示例的部分默认描述也有差异，例如会话重绑条件。

验证重点：原生 YAML 回读、修改一个字段保留其余字段、旧配置兼容、412 冲突、重启字段提示，以及真实核心接收正确路径。当前仅完成源码核对，没有验证用户正在运行的配置。

### 2. OpenCode 生成模型补全附件与多模态能力（高优先级，小至中等）

来源：正式版 v0.3.69 中的 [`54432720`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/54432720b1a4f5936e9990e5f33b76b2897f41e3)，修复客户端在请求到达代理前阻止图片粘贴/PDF 附件的问题。

本地不是完全没有多模态声明：[local-presets.js](../src/lib/provider-switch/local-presets.js) 已给 Qwen 模型写 `modalities.input:[text,image]`；[opencode-provider.js](../src/lib/provider-switch/opencode-provider.js) 也能转换为 v2 `capabilities`。但生成的 v1 模型缺 `attachment`，任意新增模型的能力补全也没有统一入口。

只读 Node 检查得到：`opencode_ollama/qwen3.5` 和 `opencode_vllm/Qwen/Qwen3.6-27B` 均有 image 输入，但 `attachment` 未定义。

建议以现有模型元数据为依据补全 v1/v2 各自所需的原生结构，保留用户覆盖；未知模型保持保守声明，不能把所有支持 image 的模型都推断成支持 PDF 或图片输出。贯通本地预设、生成配置和原生编辑器，继续保留 OpenCode 2 的 `providers` 优先级与最小投影。

验证重点：生成配置形状、两种原生格式往返，以及对应 OpenCode 版本的图片粘贴/附件操作。当前没有实际启动 OpenCode，不能宣称本机粘贴问题已复现或修复。

### 3. 路由校验及时反馈，并增加保存前变更预览（高优先级，小至中等）

来源：正式版 [`8436c3a4`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/8436c3a4e9314afbcae523405b0407668b98e1f1)、[`15f663f0`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/15f663f0619717c5466ef509181f710ffdbbc921)；保存前预览来自主线 [`310c4e0f`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/310c4e0f4b9f3dcd48f1ee47cf98dd382dabd6b2)。

本地 [settings-tab.jsx](../dashboard/src/pages/settings-tab.jsx) 的会话有效期是自由文本，保存禁用条件只检查重试数值；后端也没有该字段的时长校验。核心 `homeSessionAliasTTL()` 对 `3` 这样的无单位输入直接采用默认时长，用户可能以为自己的值生效。

建议输入 `3` 时直接说明“需带单位，例如 1h、30m、1h30m”，前后端校验一致，并显示所有阻止保存的具体原因。

本地 [routing-ladder.jsx](../dashboard/src/pages/routing-ladder.jsx) 已有草稿、ETag 和 `rebaseRoutingDraft()`，可在现有展开面板内增加“将修改哪些组/Key 的优先级、权重”预览。确认后的保存仍需重新检查版本；不以预览代替并发保护。显示沿用隐私模式，预览不包含原始 key。已有设置提示文案只补缺项，不重复改写。

### 4. 外部核心 v8.0.53 → v8.0.54（高优先级，修改小、验证中等）

这是 Easy 依赖核心的独立更新，值得与上述配置兼容一起评估：

- [`606e667a`](https://github.com/router-for-me/CLIProxyAPI/commit/606e667a8ef17d05b4aa18bb52b262b5252f70e4)：清理 Codex input item ID 的非法字符。
- [`fb30a9e8`](https://github.com/router-for-me/CLIProxyAPI/commit/fb30a9e8bb4ac06c2748da667515ad81920aca4f)、[`061ffe6f`](https://github.com/router-for-me/CLIProxyAPI/commit/061ffe6fbc222b43e7bfd39fc77536e3b1e93858)：识别 Claude 会话中途的 effort 指令，并用于 Devin 模型变体选择。
- [`6e103599`](https://github.com/router-for-me/CLIProxyAPI/commit/6e10359968392c5fef1483cb091393d5fe10aeac)：插件无法静止时中止热重载，协调用量重放。
- [`6d7e6a3b`](https://github.com/router-for-me/CLIProxyAPI/commit/6d7e6a3bb9da6f53bac316cea17e8061002cee7d)：新增缓存图片/音频及 Interactions 模态用量提取。
- Antigravity fallback 版本和模型发现修复。

继续下载外部二进制，先跑隔离的 [proxy-core-smoke.cjs](../scripts/acceptance/proxy-core-smoke.cjs)，覆盖四协议 JSON/SSE、取消、RESP、ETag 和账本连续性；补 ID、effort、插件重放的相关场景。多模态字段先核对实际 RESP 输出，再按需要接入有界数值明细，不把缓存或模态子集再次加到账本总量。

通过后再修改新安装 pin。修改 pin 不代表替换现有安装；本轮未下载或运行新版本二进制。

## 第二批：额度和管理体验

| 候选 | 本地差距及融合方式 | 优先级 / 工作量 |
| --- | --- | --- |
| **Proxy 上游的 Z.ai Coding Plan 额度** | 主线 [`d6d03ef3`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/d6d03ef3c3e12101f163137777e78443fbdad78b)、[`2ffde684`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/2ffde684fa18bbd24398e8286c895a2a7c52b2dc) 新增。Provider Switch 已有 Zhipu/Z.ai，不能称为全新额度来源；值得扩到 Proxy 上游逐 Key，显示 5h/周/MCP 限额。复用后端查询与凭据范围缓存，CN/国际 host 分开，显式操作才查询。 | 中 / 中 |
| **额度解析补强** | [plan-quota.js](../src/lib/provider-switch/plan-quota.js) 的 `parseZhipu()` 严格比较数字 `unit`，且只接受 `percentage`。合成数据证明：单独 `unit:"6"` 的周限额被归为 `five_hour`；只有 `usage/currentValue/remaining` 时抛 `Unrecognized Zhipu quota`。参考 Easy 的数值归一化、计数优先和团队无 number 处理，未知窗口保留未知，避免靠排序猜 5h/周。新增 host 前核对本地原生支持。 | 高 / 小至中 |
| **多账号紧凑列表 / 等高卡片** | 正式版 v0.3.71 的 [`2ed30bbd`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/2ed30bbdc43105b35f639b6227c34213523155a4)。Providers 当前固定卡片网格；紧凑行显示账号、状态、套餐和最低剩余，展开再看详情，适合账号多时扫视。额度页与凭据页分别记住选择，保留键盘操作、隐私显示及现有筛选。先做紧凑/卡片两种即可，堆叠收益较低。 | 中 / 中 |
| **MCP 传输筛选、JSON 导入导出和详情** | v0.3.73 已发布。当前 [provider-mcp-panel.jsx](../dashboard/src/pages/provider-mcp-panel.jsx) 已有多应用管理、原生导入、搜索、Hub/envref/工具过滤；可补 stdio/HTTP/SSE 筛选、详情查看和本地 JSON 导入导出。继续使用当前 SSOT，导入显示冲突及修改预览，导出明确处理敏感字段。 | 中 / 中 |
| **Skill 文件树与内容阅读** | v0.3.73 已发布。主 Skills 页已有来源筛选、安装/更新/移交和详情，但 [SkillDetailPanel.jsx](../dashboard/src/pages/SkillDetailPanel.jsx) 主要显示属性/使用数据，缺本地文件阅读。可补文件列表及 SKILL.md/文本阅读，复用现有 inventory；只允许已校验技能目录下的有界只读访问。 | 中 / 中 |
| **Claude 原生回复语言** | 主线 [`867372d4`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/867372d431f9500fb5e1598e1dd10b97badce64d) 写 `settings.json.language`。可补“不管理 / 默认 / 选择语言 / 自定义”，沿用当前配置环境和备份机制；保存语言只改该字段，保留已有用户设置。比新建整段系统提示词更直接。 | 可选 / 小 |
| **自定义 CLI 启动参数** | 主线 [`56c3a884`](https://github.com/router-for-me/EasyCLIProxyAPI/commit/56c3a88498ccdf1e99476b4d1f71459803c3dbcf) 与 Windows 后续修复。AiTool 通用客户端启动器尚不等价，已有 agy 启动可以先扩展。参数存为数组、直接传进程；禁止覆盖 AiTool 管理的目录/model 参数，保留密钥仅进程注入和原有执行策略。 | 可选 / 中至大 |

表中的缩写提交用于定位功能；正式实施应固定本次主线最终状态，不能只拿早期提交而漏掉后续修复。

## 已有或暂缓

- **Codex 模型排序已实现**：本地 `CodexCatalogEditor` 有拖动手柄、Pointer/Keyboard sensor，并按数组顺序保存。Easy 主线新增上下箭头不是本地缺少排序，可按需要补显式按钮，优先级低。
- **凭据标签、批量操作、连接池、路由阶梯和配置环境**：11 月 3 日已融合。Easy 后合入旧分支使这些仍出现在比较历史中，不重新列为待实现功能。批量操作继续用真实 runtime identity，保留重名保护。
- **语义路由插件**：主线新增，AiTool 已有 `aitool/auto`、显式 intent 分类与 Magpie 委托。可以借鉴候选/回退模型再次验证、对 Messages/Responses 文本的支持；暂不再安装一套相同用途的路由器。分类和服务请求仍各计一次，事件不留正文。
- **周重置临近优先插件**：有较多 Codex OAuth 账号时有价值，可列为后续可选功能。Easy 文档只验证固定 v8.0.48，且仅支持实体 Codex OAuth 凭据；在 AiTool 的 v8.0.53/54 上必须重新做真实 ABI 和调度验证。不能靠 UI 重排账号或修改手动 priority 模拟它。
- **OpenClaw MCP 写入**：主线已加入 `mcp.servers` 写入，AiTool 当前明确不投影 OpenClaw MCP。要先核对目标 OpenClaw 原生版本确实读取此结构，再设计归属、锁、备份和删除回收；Easy 自身写出的 JSON 及其单元测试不足以证明原生客户端支持。Skill 管理已有 OpenClaw inventory，不照搬第二套注册表。
- **内置 TLS 反向代理**：v0.3.73 有基础功能，主线仍补关闭状态、重启标记、核心配置约束和界面。AiTool 本机 loopback 用途当前收益低；已有 Docker/外部反向代理方式，暂缓新增证书与监听服务。
- **预览通道、自动发布、打包核心版本同步**：这是 Easy 的发行系统，与本 fork 的“不发布、独立下载核心”约定不符。保留用户手动安装核心的原则即可，不移植发布流水线。
- **Windows WebView 进程恢复、企业根证书**：值得在对应平台出问题时专项适配，不能直接复制 Easy 的 Rust 宿主到 AiTool WinForms/WebView2。当前 Linux 没有原生复现证据。
- **Copilot 读取误报、Agent SQLite 账本、Claude credits**：AiTool Copilot 用原生 session-store/App DB 和 OTEL，额度经核心插件结构读取，并非 Easy 此次修复的目录扫描/浏览器响应链。只核对实际缺口，不接入另一套账本，也不把云会话余额展示描述为新增付费路由能力。

## 建议实施顺序与验证边界

1. 修正配置路径和 TTL 校验，补流式/冷却的必要控件；补 OpenCode 附件声明。
2. 隔离验证 v8.0.54 后更新新安装核心 pin；修额度解析，再扩 Proxy 逐 Key Z.ai 查询。
3. 路由变更预览、紧凑账号视图、MCP 筛选/导出及 Skill 文件阅读。
4. 根据实际使用再做语言、启动参数、周重置插件与原生平台专项改进。

本轮证据包括 GitHub 正式版/主线/比较 API、固定源码和本地只读合成输入检查。源码与 API 快照暂存 `/tmp/aitool-easy-review-20261105/`。未运行完整测试或生产构建，因为没有业务代码改动；未验证真实供应商额度、Windows/macOS、OpenCode 运行时和 v8.0.54 二进制行为。
