# Kimi 原生运行选项

在供应商切换页选择 Kimi，展开「运行选项」，可以编辑主模型的思考开关/等级，以及子代理的默认模型、模型池和用途。配置直接写入当前目录的 `config.toml` 的 `[thinking]` / `[secondary_model]`，独立于供应商预设和官方账号登录。

保存前检查所有模型引用、默认模型、模型池和可用 effort。关闭思考保留原等级；恢复继承仅删除本编辑器管理的字段。始终思考的模型不能关闭；OpenAI 类型的思考模型必须在原生模型配置中声明 `off_effort`，才能关闭。主模型受 `KIMI_MODEL_THINKING_EFFORT` 控制时会显示环境覆盖说明，但接口不返回环境变量原文。

修改供应商、应用或目录前，页面会保护未保存草稿。遇到外部配置修改，保存报冲突并保留草稿；撤销后可重新加载当前配置。保存使用原生/投影锁、文件与目录 revision、预写恢复记录，保留其他配置及凭据。

本地鉴权接口：`GET /api/provider-switch/kimi/runtime-options` 返回配置快照、能力与 revision；`PUT` 携带 revision 和完整选项草稿。未鉴权请求、失效 revision、目录切换和不相容配置拒绝写入。

## 验证与限制

Linux 官方 Kimi 2.6.2 在隔离 HOME 中成功加载经 AiTool 保存的模型池、关闭思考及恢复继承配置；每次只调用 loopback fixture，未使用真实账号或模型服务。归档 SHA-256 为 `4674a0f54c055336b497bab1502684c718819e7896cb895a2999f5dcc3960387`，已核对官方 checksum。

复现：`node scripts/acceptance/kimi-runtime-options.cjs /absolute/path/to/kimi`；界面：`node scripts/acceptance/kimi-options-ui.mjs`。界面验收使用已构建 Dashboard 和真实鉴权运行选项 API，覆盖简繁、明暗、桌面/390px 手机共 128 张截图，包括 loading/saving、空用途、不相容 pool、冲突、恢复、键盘及目录/应用草稿保护。独立复核的两项修复均 resolved/ship；文档比对无新增系统冲突。证据仅保存在本地 `.impeccable/review/20261118/kimi-options/`。

真实账号、Windows/macOS 原生客户端、物理手机和屏幕阅读器尚未验收。详细测试次数及范围见 [本次实施记录](upstream-integration-2026-11-18.md)。
