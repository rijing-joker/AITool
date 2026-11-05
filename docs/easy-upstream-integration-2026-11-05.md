# EasyCLIProxyAPI 全量适配 — 2026-11-05

按用户“规划一下，全都合进来”的授权，完成 [固定快照评估](easy-upstream-review-2026-11-05.md) 中与 AiTool 架构兼容的功能，包括原先暂缓的本地插件、TLS 和 OpenClaw MCP。Easy 对照主线 `feaa0547b4d91dcc282371fd9071225b0a051c5b`；核心新安装基线 **8.0.54**。正式版 v0.3.73 后的主线内容不称作 v0.3.73 已发布功能。

## 已适配行为

| 能力 | AiTool 中的行为 |
| --- | --- |
| v8 设置 | 后端集中维护原生路径与类型白名单；旧字段兼容读取，原生值优先。稀疏写入保留其他配置，继续使用 ETag/If-Match。会话 TTL 要求带单位；Codex 启动超时允许原生的 `0` 与关闭哨兵。 |
| 流式、冷却、客户端 | 设置页新增保活、握手超时、冷却持久化、子代理亲和、搜索缓存、请求限制/压缩、Codex/Claude 模型冷却等可折叠控件。留空沿用核心默认值；校验错误和保存冲突保留草稿。 |
| OpenCode 附件 | 统一从已有输入能力生成 v1 `attachment`，转换 v2 原生 `capabilities`；保留显式 false 和用户覆盖，未知能力不推断。 |
| Z.ai 额度 | 数字字符串归一化、计数优先、团队周窗口、MCP/未知窗口；Proxy 上游按当前原生组/Key 的摘要身份手动查询。只访问对应 CN/global 固定官方 host；缓存隔离 key/base URL，替换后失效。 |
| 路由/排序 | 优先级与权重的保存前变更预览不显示密钥；保留原有草稿重放及冲突保护。Codex 模型目录添加显式上/下移动按钮。 |
| 卡片布局 | 凭据页和限额页分别记住等高、堆叠、紧凑模式。紧凑行保留账号/状态/套餐；已手动查询的凭据额度显示最低剩余，限额行显示最低剩余并展开详情。 |
| MCP | stdio/HTTP/SSE 筛选，安全详情，版本化 JSON 本地导入导出。默认隐藏 literal env/header/argv 值并保留环境引用；显式勾选可导出凭据。导入仅新增，先显示冲突与预览，在提交锁内重查 revision；保留工具过滤元数据。 |
| Skill | 用当前 inventory 身份定位本地来源，显示可折叠文件树和只读 UTF-8 内容。目录深度/数量/大小有界，拒绝子路径链接与越界，读取前后校验文件 revision；变化后需重新加载。 |
| Claude/启动 | 原生 `settings.json.language` 支持不管理、客户端默认、选择/自定义。只改拥有字段，保留设置、私有备份和 Claude 原生锁。Claude/Codex/agy/DSH/OMP 启动参数存为数组，经既有终端/隔离账号启动链传递，不能覆盖托管模型、目录、配置档或凭据。 |
| 语义路由 | 原有 `aitool/auto` 增补 Messages/Responses 文本和图片识别、候选重新校验、移除模型的跳过、分类失败回退。JSON/SSE 剥离外层 usage，保留协议事件和内容；事件仍无正文。另提供显式别名的可选原生 semantic-router 插件。 |
| 周重置调度 | 可选 `weekly-reset-priority` 原生插件使用正式宿主凭据/HTTP/调度契约，在同一最高手动优先级的实体 Codex OAuth 候选中选择最早可信周重置。未知/耗尽/过期/不支持/停用均回退原生调度，不改账号 priority。 |
| 本地插件管理 | 设置页显示真实核心插件列表、字段元数据、有效状态、原生配置 JSON；按 ETag 保存。本地库按平台/架构检查并复制到受管私有目录，禁止覆盖，安装配置保持关闭。加载库的移除遵守核心的重启限制。源码与说明见 [plugins](../plugins/README.md)。 |
| TLS | 可选独立 HTTPS 推理入口，默认关闭、loopback、8443，要求用户提供有效匹配证书/私钥。管理路径拒绝，支持 JSON/SSE，WebSocket 返回 426；有并发、请求大小、超时、取消和背压限制。控制口只在 loopback 且认证/pid 核验；与核心一起启停，恢复预算三次，手动操作取消旧恢复代。 |
| 系统 CA | Node 24 下载/请求链合并系统根、内置根和显式额外根；保留证书与主机名验证。不安装系统证书。 |
| 多模态用量 | 保存核心 RESP 中有界的缓存图片/音频等数值明细，重复归一化保留明细；模态/缓存子集不再次累加到账本。 |
| OpenClaw MCP | 原生 `openclaw.json` 的 `mcp.servers`，读取 JSON5、写 native stdio/sse/streamable-http、保留未知字段。配置+归属 receipt 使用私有事务/恢复备份；未知冲突/外部修改保留原文件。关闭标记 enabled=false，删除仅删除拥有项；Hub 开启时 OpenClaw 保持原生 direct。 |

凭据标签、批量 runtime 身份、连接池、配置环境、CLI 账本/credits 和导航已在前次融合实现，本轮核对后复用。Windows `DashboardWindow`/`QuotaWidgetWindow` 已有 WebView2 实际退出恢复、重入和退出保护，未重复移植 Easy 的 Rust 宿主。发行/预览流水线不适用于个人 fork，未迁移。

## 原生契约与证据

OpenClaw 官方 npm [2026.10.10](https://www.npmjs.com/package/openclaw/v/2026.10.10) 归档已按 registry SHA-512 integrity 校验：

- `dist/zod-schema.root-support-Ber15eTt.mjs` 的 `McpServerSchema` 接受 command/args/env/cwd/url/transport/headers/enabled 等原生字段。
- `dist/mcp-config-C4a1O1pg.mjs` 的 `resolveConfiguredMcpServers()` 读取 `sourceConfig.mcp?.servers`，交给 native normalize；`mcp-cli-mI2r-A7N.mjs` 使用同一注册管理链。
- `dist/mcp-config-normalize-BD-xidlv.mjs` 定义原生 transport/别名归一化。依据客户端代码实现投影，而非仅证明 JSON 可写。

核心 Linux amd64 8.0.54 归档 SHA-256：`cf589143bead2cb2ad9a26881b35fe6f1e63f8a7bbd02cadb127bc32cb0c1c11`。真实核心只在临时目录运行，推理、配额和代理服务均为本机合成服务；没有替换已安装核心或使用真实账号。

## 验证记录

| 检查 | 结果 |
| --- | --- |
| Node 24 全量 | 4,689 成功，12 条件跳过，0 失败（4,701 总计）；后续边界收紧另跑相关模块回归。 |
| Dashboard | 163 个文件 / 1,231 项全套复跑成功。最后排序/手机行布局修正后，22 项相关回归成功（含新增的移动元数据/边界断言）；Skill/TLS 边界另验 11 项，含超大、二进制和非法 UTF-8。暗色文字修正后，3 项设置/Skill 现有回归、生产构建与 UI 硬编码校验成功。 |
| 核心隔离 smoke | 26 上游调用 / 26 唯一记录；四协议 JSON/SSE、工具/工具结果、gzip、取消 499、RESP 与重启账本连续性、ETag 陈旧写拒绝、原生设置往返、缓存图片/音频子集、原生插件关闭安装/陈旧 revision/不覆盖均成功。 |
| 固定核心源码 | input item ID 执行器专项，以及 thinking、pluginhost（含 quiesce）、usage helpers、redisqueue 原有回归通过。源码快照 `78a9cc9aaa8ae90a66300d9cbddfe7c894307622`。 |
| 原生插件 | Go 1.26.10 race 测试与 Linux amd64 构建通过；semantic-router 真实核心加载、显式绕过、SSE 工具、递归/畸形/错误/超时回退、持久化/停用通过；weekly 真实 ABI、重置顺序变化、缺数据和关闭回退通过。 |
| TLS | 合成证书正/反例、管理/路径拒绝、JSON/SSE、detached 启停、revision、认证控制和取消恢复通过。证书/私钥读取固定缓冲区有界，前后校验大小与纳秒级文件时间；超大证书拒绝回归通过。 |
| 前端/构建 | TypeScript strict、生产构建、copy/zh/zh-TW/硬编码/架构校验通过。保留现有 Vite 大 chunk 提示。 |
| 打包边界 | npm dry-run 的 795 个文件中没有插件源码、SDK、原生插件库或核心二进制；三平台原生 bundler 仍只复制既有 CLI/src/dashboard 与运行依赖。 |
| 浏览器 | 1440px 桌面 / 390px 手机 × 明暗主题，126 张有效截图；页面无横向溢出、无脚本错误。检查配置校验、路由预览、逐 Key 额度、三种凭据布局、限额、Skill 文件/过期/空态、模型排序、TLS 保留错误草稿/运行状态。MCP 在真实隔离 API 上验证脱敏导出、JSON 预检及新增导入。独立复核提出的暗色额度/元数据文字修正后，同路径重拍 23 张受影响截图；12 项计算样式检查均为 #a3a3a3，#171717 上对比度 7.11:1。 |
| 独立设计复核 | 初次完整复核为 fix，只列出一项暗色任务文字对比度修正。修正评分为 resolved，最终 disposition: ship；该 verdict 仅评分列出的修正，不是新一轮全表面审查。原代理两次因 Azure 路由错误无法续接，换一个独立代理完成修正评分。记录见 `.impeccable/review/20261105/finish-review.md`、`finish-verdict.md`。独立 documenter 已完成 `design-conformance.md`：沿用现有设计系统，PRODUCT/DESIGN/sidecar 校验值不变；既有偏差另记且未修复。静态 detector 仅运行一次，18 个修改目标无发现。 |

`node scripts/acceptance/proxy-core-smoke.cjs /absolute/path/to/cli-proxy-api` 可复跑核心 smoke；传 `AITOOL_SMOKE_PLUGIN=/absolute/path/to/weekly-reset-priority.so` 可增测本地安装。周重置真实宿主测试需显式 `WEEKLY_CORE` 与 `WEEKLY_PLUGIN`；普通 Go 测试缺少这些值会跳过宿主测试，不能冒充真实联调。

未实测真实 Z.ai/ChatGPT 等供应商额度、真实 OpenCode 图片粘贴、OpenClaw 已安装客户端调用、Windows/macOS 原生宿主/库构建。核心 Chat/Gemini 的部分干净 EOF 截断行为仍为上游限制，smoke 如实报告。上述限制不替代已通过的本地契约/合成验证。

应用版本未改，没有发布、部署、系统信任安装或自动启用外部服务。核心仍独立下载；插件源码/SDK 构建依赖与产物不进入 app/npm 包。

## 未提交代码复核后的四项修复

- MCP JSON 导入检查所选客户端的原生同名条目，包括禁用项、DSH 各配置档和 Hub 恢复副本。提交按 Hub → 原生文件 → 注册表的锁顺序重新检查冲突，冲突返回 409，保留原生文件和注册表。原生文件损坏时拒绝导入；原本跳过的未安装客户端仍跳过写入，不因创建锁而生成客户端目录。
- 启动参数拒绝 Codex `-c`、`-m`、`-p` 的分离和连写形式，并拦截可替换托管配置的客户端入口；按客户端区分短参数，保留 Claude `-p` 和 `--` 后的字面提示文本。
- TLS 只在设置校验及原子写入成功后取消旧恢复任务。陈旧 revision、无效证书和写入失败均保留已启用的恢复监控。
- 客户端标签切换发现未保存的语言或启动参数时显示现有草稿确认框；继续编辑保留内容，明确丢弃才切换。保存期间阻止切换，保存失败继续保护草稿；客户端配置面板使用独立 React key。

专项回归：后端 33 项、配置页 11 项通过，覆盖原生同名条目、等待写锁时出现冲突、全客户端及 Hub 成功导入、参数别名、TLS 保存失败和客户端草稿交互。Node 24 全量复跑 4,711 成功、12 条件跳过、0 失败。TypeScript strict、生产构建、copy/locale/硬编码/架构校验通过。

Dashboard 全量最终复跑 163 个文件、1,235 项全部成功。首轮与后端测试及构建并行时，排行榜测试出现一项超时及一项后续失败；单独全量复跑通过。静态构建配合模拟 API 的浏览器验证覆盖 1440px/390px × 明暗主题：草稿取消保留、键盘切换及丢弃、保存期间阻止切换、保存失败重试均通过，弹窗焦点位于内部，无页面横向溢出或脚本错误；本轮未启动真实客户端或使用真实账号。
