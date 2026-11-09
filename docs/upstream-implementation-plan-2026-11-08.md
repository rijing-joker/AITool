# 2026-11-08 增量融合实施计划

按用户“按照你推荐的顺序实现”的授权，落实 [固定快照评估](upstream-review-2026-11-08.md)。沿用现有设计、外部核心、原生配置归属与隐私边界；每阶段记录实际结果和未实测边界。

- [x] A. DSH seed/身份去重与保守纠正；WorkBuddy 完整日志；Codex flattened buckets/ctime；长历史同步生命周期。
- [x] B. Codex 刷新写回防切号覆盖、绝对目录指针、普通 live 配置软链接；Argon 独立额度、ZCode 手动预算、Skill bytecode 兼容。
- [x] C. Gemini SKU/生效日期与 edge parity；8.0.60 实际核心 smoke、插件 ABI 和恢复 journal。
- [x] D. TPS 双口径、模型健康启停/排除范围、额度备注/紧凑视图、Claude 缓存期限、有界下载重试。
- [x] E. Antigravity 会话浏览器元数据/Insiders、手动余额、MCP 调用方权限/并发完成适用范围扩展。
- [ ] E2. 独立 Antigravity steps/analytics 与真实 agy ACP 推理验收按需继续；现有已安装 Magpie bridge 复用，不把未验证能力算作新增完成。
- [x] F. Node/dashboard 回归、生产构建与校验、隔离 API/浏览器、独立界面复核、模块说明和最终验收记录。

统计修复必须在独立目录连续同步两轮，保留其他来源与失败重试。账号/配置测试使用合成凭据；不触发用户真实登录。核心安装基线变化不会替换已安装版本。应用版本不变，不发布、不部署共享云。

已实施行为、证据和边界以 [最终集成记录](upstream-integration-2026-11-08.md) 为准。Gemini 官方价表独立核验、原生客户端/Windows/macOS 执行与真实供应商账号联调未在本轮完成。
