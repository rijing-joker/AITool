# 2026-11-03 上游增量实施

范围以 [评估](upstream-review-2026-11-03.md) 的适用项为准。用户已授权全部实现，包括可选管理功能。沿用当前工作区的 10-31 集成及 Docker/serve/Sessions 修改；不发布、不部署共享云、不触碰真实账号。

## 实施批次

- [x] A 核心：v8.0.53 安装基线、独立 smoke、组及逐 key 连接池。
- [x] B 统计/配置：Pi 官方子代理及增量回填；OpenCode v2 容器/模型结构；零 token 请求、未定价、速度档位；Qoder 缓存新鲜度。
- [x] C 额度：所有隐藏卡读取门控；Cursor/Kimi/Grok/WorkBuddy 范围缓存；ZCode 地区快照；赠额过期、WorkBuddy 短预算和 CN 估计。
- [x] D 原生/性能：DSH 实体去重；Pi MCP 验证；Claude 原生保存锁；首次启动；Sessions 统计裁剪/有界缓存/压缩；macOS 静默启动。
- [x] E 管理：OAuth 标签/批量/路由梯队与统计；DeepSeek 余额及 DeepSeek/OpenCode 状态；Kimi TOML；本地/账号阅读范围；Hub 元信息/envrefs；skills 外部来源及 Kimi/Pi；指纹账号固定能力；WSL 配置环境；ZCode 原生目录；OpenCode Free 协议增量。
- [x] F 验收：定向回归、连续两次解析/同步、Node 24 全量测试、dashboard 测试/TS/build、copy/locale/hardcode/guardrails、界面多尺寸/主题/语言与异常状态、文档/归属说明。

## 实现边界

账号固定和路由设置必须对应核心可执行能力；未提供的能力明确返回 unavailable，不能仅保存标签就宣称固定。WSL/原生设置采用现有备份及冲突保护。所有额度读取仅显式可见/启用来源，缓存不能跨凭据、账号、团队、地区或已过期窗口。估计额度仅展示。Sessions 只读，统计不存正文；云读取范围独立于上传开关。

## 证据

实施时在此记录实际检查命令、结果及平台限制。合成检查只证明本地逻辑，不代表真实供应商或原生平台验收。

实际入口、实现取舍、验收结果和能力边界见 [实施与验收](upstream-integration-2026-11-03.md)。指纹账号 pin 按真实核心能力明确不可用；未伪装成可执行功能。
