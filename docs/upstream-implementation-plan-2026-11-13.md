# 2026-11-13 五上游融合实施计划

按用户“行，按你的推荐来”的授权，落实 [11 月 12 日固定快照评估](upstream-review-2026-11-12.md) 中适合现有架构的候选。沿用 `dev` 普通提交，不发布、不部署 upstream 服务。实际供应商认证及平台验证以明确证据为准；开发验证使用隔离目录与合成上游。

## 进度

- [x] Codex ordinal fork：共享同步/analytics/transcript 归属，完整物理记录验证，缺失或已结束父日志不阻止已证明的子线程计量。
- [x] 云 refresh：页面与后台共享旋转 grant，user/CSRF 缓存、实例/会话撤销与错误分类。
- [x] Fable 5.2、Argon 别名和 Carbon 定价；Gemini 4 按事件日期切换 introductory/standard，五份 edge 保持一致。
- [x] agy 1.5 身份、资格、project 额度和 Ultra 5x/20x。
- [x] Insiders analytics 扫描与 status。
- [x] 实际核心 8.0.67 与两个可选插件 SDK/ABI；新配置选择和 failure code 展示。
- [x] DSH performance 与 Kimi booster wallet。
- [x] Copilot native BYOK 配置、验证、Provider Switch 管理。
- [x] 额度 search/sort/pagination、Codex live subscription expiry。
- [x] 明确操作的模型目录刷新和受管 Codex catalog 同步。
- [x] Skill 新建、重同步快捷入口和读列表减负。
- [x] Codex Desktop 临时聊天显示分组。
本轮范围已由用户明确收敛为“先完成核心和常规管理增量”。WorkBuddy 原生账号/IPC、Alibaba Token Plan、MCP 多账号、共享环境变量均留到后续按需扩展。

- [x] 全量测试、copy/locale/guardrails、Dashboard 生产构建、浏览器及技能要求的独立界面复核、实施文档与最终提交。

北京时间 2026-11-14 完成收尾：补齐 Kimi 六语言百分比插值和手机 Skill 名称布局，21 项相关界面测试及最终构建通过；重新取得 52 个浏览器验收截图，28 项记录操作，页面错误/缺失资源均为零。独立复核因服务错误重试后给出 `ship`，文档核对完成。真实供应商认证和其他平台的验证限制见融合记录；本地截图不纳入代码提交。

较大的独立引擎候选（native history bucket 迁移、完整 MCP OAuth/roots/sampling/elicitation、Magpie ledger feed、内容过滤/记忆/大型上下文、IDE Enterprise Gateway 和 tunnel）保留在评估的独立阶段，不作为本次管理增量。

## 已取得的验证证据

首批专项：Codex 原有 14 项及新增 10 项通过；云 auth/security/refresh 87 项通过；pricing/五份 edge 114 项通过。官方价格页尝试分别返回 403/timeout，价格来源仍明确注明固定上游核对记录，没有宣称独立官方验证。

核心 8.0.67 Linux release 归档 25,611,886 字节，SHA-256 `5edaf5180be7d1aa31a0aaae0fc115d715b43001b7572c69709ed155f3a7d876` 与 GitHub asset digest 一致。已有隔离四协议 smoke 26 次上游调用、26 条记录、26 个唯一请求通过；已完成两插件实际 ABI 加载、两个默认 transport 合同专项以及新增 native 配置读取，现已把新安装 pin 和插件 SDK 更新为 8.0.67。

本轮完整实施与验证边界见 [融合记录](upstream-integration-2026-11-13.md)。
