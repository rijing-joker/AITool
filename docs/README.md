# 文档索引

当前功能以源码与模块指南为准，实施记录保留各阶段的验收范围。项目规则只维护在 [CLAUDE.md](../CLAUDE.md)，[AGENTS.md](../AGENTS.md) 保持入口指针。

## 入门与项目全貌

| 文档 | 内容 |
| --- | --- |
| [README](../README.md) / [简体中文](../README.zh-CN.md) | 产品功能、快速启动与入口 |
| [architecture.md](architecture.md) | 技术栈、数据流、统计/配置/正文支持边界、代码/API/存储定位 |
| [running.md](running.md) | CLI、开发服务器、桌面壳、平台应用、Docker 与排错 |
| [PRODUCT.md](../PRODUCT.md) / [DESIGN.md](../DESIGN.md) | 产品原则、设计 token、主题与组件约定 |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | 本地验证、修改入口和个人 fork 工作流 |
| [PRIVACY.md](PRIVACY.md) / [SECURITY.md](../SECURITY.md) | 统计与正文边界、凭据、网络行为与本地信任模型 |
| [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) | 代码与资源归属；许可证随各适配模块保留 |

## 当前模块指南

| 文档 | 内容 |
| --- | --- |
| [magpie-integration.md](magpie-integration.md) | MCP 检查/envref/过滤、诊断、组合方案、分发、WorkBuddy/Zed、订阅适配、工具/路由 |
| [kimi-runtime-options.md](kimi-runtime-options.md) | Kimi 主模型思考、子代理池、原生 revision 保存与草稿保护 |
| [copilot-proxy.md](copilot-proxy.md) | Copilot CLI / VS Code 连接、模型选择和恢复 |
| [opencode-free-integration.md](opencode-free-integration.md) | 可选免费模型目录、独立 adapter、生命周期及限制 |
| [openclaw-integration.md](openclaw-integration.md) | OpenClaw 统计接入与兼容处理 |
| [opencode-go-limits.md](opencode-go-limits.md) | 官方 Go 用量 API 与显式本地估计 |
| [devin-limits.md](devin-limits.md) / [devin-usage.md](devin-usage.md) | Devin 配额读取和用量解析 |
| [qoder-cn-limits.md](qoder-cn-limits.md) | Qoder CN CLI 订阅、额度与 add-on credits |
| [antigravity-limits.md](antigravity-limits.md) | Antigravity 限额来源与保守处理 |
| [antigravity-session-performance.md](antigravity-session-performance.md) | 原生会话 timing、样本门槛、日期范围、私有 SQLite 读取与缓存 |
| [agy-session-delete.md](agy-session-delete.md) | Linux 原生会话删除、OS 锁、明确身份、私有恢复及官方 CLI 验收 |
| [agy-accounts.md](agy-accounts.md) | 默认登录与 scoped 保存账号、Windows 凭据后端、指纹恢复和平台门禁 |
| [antigravity-acp.md](antigravity-acp.md) | 独立原生账号、可选文本/工具 API、显式启停、核心计量与平台边界 |
| [fixed-task-checks.md](fixed-task-checks.md) | 显式固定任务、确切原生密钥、隔离核心、后台取消与未知计量 |
| [command-library.md](command-library.md) | 原生命令发现、全文导入、参数边界、显式分发与私有恢复 |
| [ollama-cloud-quota.md](ollama-cloud-quota.md) | 正式云端额度、独立账号、条目 Key、显式查询与过期缓存 |
| [local-model-metering.md](local-model-metering.md) | Ollama 本地代理和 MLX-LM Python 钩子的显式启用与同步 |
| [qianwen-token-plan.md](qianwen-token-plan.md) | 千问控制台登录、PKCE 生命周期、原生套餐窗口与私有账号 |
| [qianfan-token-plan.md](qianfan-token-plan.md) | 千帆控制台 Cookie、月套餐与独立额度包、续期和失效恢复 |
| [provider-performance.md](provider-performance.md) | 同模型供应商性能中位数、保留范围、样本详情与只读 API |
| [trae.md](trae.md) | TRAE 本地数据库、授权读取与路径覆盖 |
| [zcode-history-correction.md](zcode-history-correction.md) | ZCode 保守历史修复与队列连续性 |
| [quality-per-dollar.md](quality-per-dollar.md) | 会话效率/价格指标的定义与限制 |

## 平台与开发资源

- [AiTool desktop 壳](../desktop/README.md)：依赖本地 checkout 和 Node，macOS app/dmg 配置。
- [Windows 客户端](../TokenTrackerWin/README.md)、[Linux 客户端](../TokenTrackerLinux/README.md)、[GNOME 扩展](../TokenTrackerLinux/gnome-extension/tokentracker@tokentracker.cc/README.md)。macOS 定义为 `TokenTrackerBar/project.yml`，运行/打包入口见 [running.md](running.md)。
- [UI Foundation](../dashboard/src/ui/foundation/README.md)、[Bot 引擎](../dashboard/src/lib/bot/README.md)、[成就资源](../dashboard/public/achievements/README.md)。
- [代码图索引](../scripts/graph/README.md)。

## 实施、研究与审查记录

以下文档保存当时的上游提交、候选方案、实施顺序、测试次数和验证边界，不是当前功能的总清单；已实施状态优先看源码与模块指南。历史测试结果不随文档更新改写。

| 记录 | 用途 |
| --- | --- |
| [2026-12-19 五上游融合实施记录](upstream-integration-2026-12-19.md) | Command Code 会话头、v0→v8 管理 API、定价与 matcher、provider-config/dashboard/本地 API/代理运行时修复、核心 8.1.31 验收 |
| [2026-11-18 五上游候选审阅](upstream-review-2026-11-18.md)、[实施计划](upstream-implementation-plan-2026-11-18.md)、[实施进度](upstream-integration-2026-11-18.md) | Kimi 子代理池、Qoder/Gemini/健康检查、定价与核心 8.0.76，以及 T3/Skill/ACP 等候选与分阶段验收 |
| [November 14 upstream integration](upstream-integration-2026-11-14.md)、[实施计划](upstream-implementation-plan-2026-11-14.md) | 核心 8.0.69、Qoder/Codex/ZCode 修复、定价别名、Tool Search、Kimi Work/Pi 和角色仓库导入 |
| [2026-11-14 五上游候选审阅](upstream-review-2026-11-14.md) | Qoder 缓存计量、Codex profile、ZCode 校验、代理定价别名、核心 8.0.69，以及 Tool Search/Kimi Work/角色导入候选 |
| [2026-11-12 五上游候选审阅](upstream-review-2026-11-12.md) | 1,181 条增量、Codex ordinal fork/云 refresh 探针、新模型定价、agy/Insiders、核心 8.0.67 和 Copilot/MCP/额度管理候选 |
| [November 13 upstream integration](upstream-integration-2026-11-13.md) | 核心 8.0.67、Copilot 原生 BYOK、AGY/Kimi 额度及常规管理增量 |
| [2026-11-08 实施与验收](upstream-integration-2026-11-08.md)、[实施计划](upstream-implementation-plan-2026-11-08.md) | 统计与长同步、原生配置/账号、Flash 定价、核心 8.0.60、TPS/缓存、MCP 调用方和本地余额 |
| [2026-11-08 五上游候选审阅](upstream-review-2026-11-08.md) | DSH 分叉/WorkBuddy 日志、Codex 迁移/切号/目录、定价、核心 8.0.60 与管理增量；含隔离差距探针 |
| [2026-11-06 实施与验收](upstream-integration-2026-11-06.md)、[实施计划](upstream-implementation-plan-2026-11-06.md) | 统计、核心 8.0.58、额度/连接、正文搜索、技能与实际验证边界 |
| [2026-11-06 五上游候选审阅](upstream-review-2026-11-06.md) | 核心 v8.0.58、统计归属/字段与额度兼容、正文搜索、Cursor 连接及 MCP/WorkBuddy 增量 |
| [Magpie 调研](magpie-integration-research.md)、[实施计划](magpie-implementation-plan.md) | 固定上游快照、选型、实施与原始验证依据 |
| [WorkBuddy 代理调研](workbuddy-proxy-research.md) | 协议、身份/usage 语义与适配验证 |
| [2026-11-03 五上游候选审阅](upstream-review-2026-11-03.md) | 核心 v8.0.53、Pi 子代理/OpenCode 容器兼容、额度缓存与停查、凭据分组和管理增量 |
| [2026-11-03 实施与验收](upstream-integration-2026-11-03.md) | 已实现入口、同步与真实核心验收、原生配置环境及平台限制 |
| [2026-10-31 五上游候选审阅](upstream-review-2026-10-31.md) | 核心 v8.0.48、统计/额度兼容、MCP 直连例外和 DSH 双配置增量 |
| [2026-10-31 五上游实施](upstream-integration-2026-10-31.md)、[实施计划](upstream-implementation-plan-2026-10-31.md) | 全部适用候选、本地工具、外观、实际核心与浏览器验收、平台边界 |
| [2026-10-29 五上游实施](upstream-integration-2026-10-29.md) | 全部适用候选、账号/Hub/Skill 恢复、原生应用与最终验收 |
| [2026-10-29 五上游候选审阅](upstream-review-2026-10-29.md) | 核心 v8.0.47、Qoder/MCP/Kimi/WorkBuddy 兼容修复与新增功能建议 |
| [2026-10-21 上游实施](upstream-integration-2026-10-21.md)、[候选审阅](upstream-review-2026-10-21.md) | agy、多来源正文、配额、恢复和桌面增量 |
| [2026-10-20 上游实施](upstream-integration-2026-10-20.md)、[候选审阅](upstream-review-2026-10-20.md) | 当日上游吸收范围 |
| [2026-10-17 上游实施](upstream-integration-2026-10-17.md)、[2026-10 上游实施](upstream-integration-2026-10.md) | 更早迁移与兼容记录 |
| [CLI Sessions / cc-switch 对照](cli-sessions-cc-switch-review-2026-10-21.md) | 阅读器语义和呈现对照 |
| [2026-10-01 Bug 审查](bug-audit-2026-10-01.md) | 历史审查与平台验证边界 |
| [设备用量拆分设计](superpowers/specs/2026-06-24-per-device-usage-breakdown-design.md) | 历史设计规格 |

- [Easy 2026-11-05 integration](easy-upstream-integration-2026-11-05.md): core 8.0.54, settings, MCP/Skill, client options and optional native plugins/TLS.

- [Skill 仓库来源与恢复](skills-repositories.md)：GitHub/GitLab/Gitea/Forgejo、不可变 commit、来源身份、下载边界与兼容迁移。
