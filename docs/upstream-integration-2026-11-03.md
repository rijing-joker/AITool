# 2026-11-03 五上游增量实施与验收

范围来自 [更新评估](upstream-review-2026-11-03.md) 与 [实施计划](upstream-implementation-plan-2026-11-03.md)。以固定快照实现适用项，保留工作区已有的 10-31 集成与 Docker/serve/Sessions 修改；没有发布、部署共享云或修改真实账号配置。

## 已实现

| 模块 | 行为与入口 |
| --- | --- |
| CLIProxyAPI | 新安装固定 v8.0.53；Proxy 上游编辑支持组及逐 Key `connection-pool`，逐字段继承、校验和 ETag 保存；设置页可编辑 Claude `native-entrypoints`，保存规范化名称。现有核心安装不会随 pin 自动替换。 |
| Pi 统计 | 识别官方 `subagent` single/parallel/chain 的 `--no-session` 用量，明细优先、缺失时汇总；跳过有独立 `sessionFile` 的结果，支持历史增量回填、项目队列及 Sessions 估算。OMP 保留独立子日志路径。 |
| OpenCode 2 | `providers` 同名整项优先，导入、原生编辑、投影、删除、诊断和跨布局三方保存贯通；兼容 `aisdk:`、原生模型字段及 variants settings/body，保留用户变体和无归属的旧项。 |
| 统计展示 | 零 token 调用保留请求数；未定价与部分费用明确标注；Standard/Fast/Ultra Fast 子集拆分展示而不增加总量；Qoder 保留源和采集时间，按年龄判定缓存新鲜度。 |
| 额度 | 全部隐藏来源在凭据/IPC/刷新/网络之前跳过；选择集合的 single-flight/缓存有界。Cursor/Kimi/Grok/WorkBuddy 使用凭据范围的 last-good，过期窗口剥离，认证失败不能由旧缓存掩盖。 |
| WorkBuddy/ZCode | 套餐、赠额、钱包分开，提示最早赠额过期；WorkBuddy 两版短输出预算不注入默认 effort，CN 本机窗口仅为估计。ZCode 另一地区的原生日志快照可持久保留，凭据变化与 reset 后失效，不附带另一地区的登录权益。 |
| 原生保存 | DSH 在锁/预检前按文件实体去重；Pi 在 SSOT 提交前校验名字、归一化碰撞及不支持的 SSE；Claude MCP/Hub 写入统一 AiTool 锁 → 原生 mkdir/heartbeat 锁。原生目录/ZCode 的已知错误用稳定错误码显示本地化的冲突、路径、schema、预算及恢复提示。 |
| 启动/性能 | HTTP 先监听，worker 执行首次初始化/维修/可选同步；健康接口显示初始化阶段，写操作未就绪返回 503。Sessions 列表服务端日期裁剪，默认省略桶/模型明细，按单项读取详情；响应缓存 8 MiB/32 项/30 秒；JSON 与构建资产支持 gzip/br 协商。 |
| 凭据/路由 | Providers 页标签筛选与批量赋值，身份包括 runtime index，重名文件不误标。上游路由阶梯保存组/逐 Key priority、weight；近期最多 1,000 请求，按唯一 runtime index/上游 key digest 展示 Key 和有效优先级指标。冲突后可显式载入最新配置并重新应用路由修改，保留其他并发设置；已编辑的分组/Key 被删除或不能唯一匹配时保留草稿并拒绝重应用。OAuth 优先级仍在 Providers 页管理。 |
| 余额/状态 | 通用 DeepSeek API Key 在配置供应商行查询 `/user/balance`，按币种显示赠送/充值余额；公开 DeepSeek/OpenCode 状态经本地服务转发，失败为 unknown。 |
| 阅读/Hub | 本地/账号阅读范围独立于上传开关，账号身份变化和跨标签页切换失效缓存；Hub 初始化只读有界介绍/工具缓存和机器名，配置变更失效；缺失 envref 仅在显式检查/调用时读取登录 shell/Windows 用户变量，进程变量优先，值只留内存。 |
| Skills | 主 manager 支持 Kimi/Pi；外部 `.agents/.skill-lock.json` 的 repo/path/ref 只在有界未重定向目录及时间/树校验后导入来源，更新前后再次校验。支持根目录 SKILL.md、main/master 兜底、保留安装 ID/共享移交回执和依赖，旧源保留恢复副本。 |
| 原生配置目录 | Provider Switch 和 Local Tools → ZCode 的目录选择支持 Claude/Codex/Gemini/OpenCode/Pi/Kimi/ZCode。本机可访问的 WSL/UNC 路径须指向现存未重定向目录；每组目录配置隔离 SSOT、当前选择和恢复回执，MCP/Prompts/Skills 跟随目录。 |
| ZCode 编辑 | Local Tools → ZCode 编辑已安装的 schemaVersion 1 原生目录、subagent defaults 与 agents 的 model/thoughtLevel。输出预算写 `config.optionSpecs.maxOutputTokens.max`；保留未修改的历史 properties 字段。保存有 revision、私有备份及 checksum 恢复；不支持的版本只读提示。 |
| OpenCode Free/指纹 | UA 更新为 2.2.5，稳定项目摘要和 b3/traceparent；terminal 名称及 ReportFindings+ScheduleWakeup 组合映射保留原名往返。当前 core 不提供可靠账号 pin，显式 pin 请求在模型发现前返回 unavailable，采样证据明确上游账号未知。 |

## 验收证据

验收脚本与回归测试都在仓库内。临时服务器、核心、同步均使用独立目录及 loopback fixture。

- `scripts/acceptance/proxy-core-smoke.cjs /tmp/aitool-core-20261103/cli-proxy-api`：真实 v8.0.53，四协议 JSON/SSE、工具往返、取消、ETag 冲突、RESP 重启连续性；连接池确实复用 socket，Responses `max_output_tokens:128` 传到上游；26 请求 / 26 用量 / 26 唯一请求；确认 v8 原生 credentials 入口。
- 释放包 SHA-256：`96bdc1ec195adc23baae6eb0413a9dce2fdccf03c0d3fd290e91aa8812e2a70d`。只在 `/tmp` 下载运行，未替换用户安装。
- `scripts/acceptance/upstream-20261103-sync.cjs`：7 + 46 = **53 tokens**，第二次同步 **新增 0 bytes**；其他来源的队列前缀和游标 namespace 保留。自动上传开关未启用。
- Sessions 200 条真实解析形状的合成复制：完整 JSON **1,109,965 bytes** → 列表 **342,165 bytes**（减少 **69%**）；gzip **5,125**，br **1,849 bytes**。不是用户真实工作负载基准。
- 新增模块与边界回归覆盖目录并发隔离、OpenCode 容器迁移、私有备份恢复、标签身份变化、额度范围/reset/认证、ZCode 超过 6h 的另一地区快照、外部 root Skill 更新/回交、未知指纹账号、路由唯一来源匹配、HTTP 初始化存活及压缩 q=0/HEAD。
- OpenCode Free adapter 本地 HTTP fixture 覆盖 chat/Responses 的 JSON/SSE 工具别名往返及实际 UA/project/trace headers，未调用真实推理。

### 2026-11-04 续接验收

沿用上面的 11 月 3 日固定上游快照，补完中断的验收；没有扩展到更新的上游版本。此前真实 v8.0.53 的协议验收记录沿用原会话结果，本次重跑本地回归、构建与浏览器场景。

| 检查 | 实际结果 |
| --- | --- |
| Node 24 全量基线：`node --test --test-concurrency=4 test/*.test.js` | 4,667 项，4,654 通过、12 跳过、1 失败。唯一失败是安装测试复制 `dashboard/dist` 时与并行构建清空目录相遇；构建完成后 `node --test test/init-local-runtime-reinstall.test.js` 的 3 项全部通过。 |
| Dashboard 全量基线：`npm --prefix dashboard test -- --maxWorkers=1 --minWorkers=1` | **160 文件 / 1,216 项全部通过**。此前与构建/Node 全量同时运行的 4-worker 版本出现资源争用超时，改为构建后单进程执行，没有扩大断言超时或删除用例。 |
| 审查补修回归 | 配置/管理/性能共 **19 项 Node**、路由/原生错误/上游编辑/凭据隐私/账号视图共 **40 项 Dashboard** 全部通过；其中新增 1 项真实 API 错误码往返、4 项路由恢复、8 项本地化错误测试。 |
| TypeScript、生产构建 | 补修后的 `npm --prefix dashboard run typecheck` 与 `npm run dashboard:build` 通过，gzip/br 构建资产生成。既有 chunk 大小及 SDK 浏览器 crypto 提示仍是构建警告。 |
| 文案/架构 | `validate:copy`、`validate:locale`、`validate:ui-hardcode`、`validate:guardrails` 全部通过；`git diff --check` 通过。 |
| 浏览器 | **18 个场景、0 断言失败、0 页面异常**；1440px/390px、浅色/深色、简体/繁体。验证表单不重叠、原生冲突及恢复、本地化路径/输出预算错误、同名凭据批量标签、服务正常/unknown、连接池继承、阅读范围及新增控件至少 40px。 |
| 路由冲突 | fixture 确实同时更改配置与 ETag；旧版本持续拒绝保存。恢复后保留 priority 12、外部新增模型与 420s 连接池设置，使用最新 ETag 保存。重排、删除及重名 Key 的保护另有回归。 |
| 两次隔离同步 | 重跑 `scripts/acceptance/upstream-20261103-sync.cjs`，仍为 **53 tokens / 第二次新增 0 bytes**，其他来源队列前缀和游标 namespace 保留。 |

浏览器和汇总证据位于 `.impeccable/review/20261103/`，完整运行日志暂存 `/tmp/aitool-continue-*.log`。状态/凭据/原生文件全部为合成数据，不含真实密钥。检查方式为全量基线加补修后的相关回归，平台与真实供应商边界仍以下文为准。

[界面初审](../.impeccable/review/20261103/finish-review.md) 记录的三项补修已在 [最终复核](../.impeccable/review/20261103/finish-verdict.md) 中全部判定 resolved，结论为 `disposition: ship`。此结论仅覆盖路由冲突恢复、原生错误本地化与新增控件 40px 尺寸，不扩大为全项目或原生平台验收。临时验收服务和独立 HOME 目录已清理，截图、脚本和日志保留。

[设计符合性记录](../.impeccable/review/20261103/design-conformance.md) 已核对现有设计规范、实现及全部 18 张截图。本次属于现有界面的常规扩展，无需新增全局设计 token；记录了已有的中性色、圆角和局部控件差异。实施计划 A–F 已全部完成，修改保留在当前工作区。

## 平台与能力边界

- Linux Node 24 已验证；macOS Swift 模型、赠额/钱包显示和 SMAppService 静默登录 guard 已修改，无法在本机编译或验证原生登录启动。Windows/WSL 原生宿主和真实供应商额度也未实测。
- 配置目录改变管理读写位置，不改变 CLI 可执行文件启动参数或统计扫描根。Claude 官方登录管理为原有单实例，替代 Claude 目录明确返回 unavailable。切换目录后旧 Hub token 不继续授权新的环境。
- 指纹账号 pin 没有对应的 core 能力，因此返回明确不可用，而不是用本地标签声称已固定上游账号。
- 真实 core 的截断 SSE 限制仍存在：Claude/Responses 标为失败 502；chat/Gemini 当前可结束为成功。此轮没有伪造 core 的失败分类，后续需上游核心修复。
- 云 edge 镜像已有请求数/速度明细适配，但本 fork 不部署共享服务。阅读账号视图不保证配置的服务已更新 schema；默认关闭的上传设置保持独立。
- 其他语言目录保留现有翻译和英文兜底，简体/繁体新增操作文案完成覆盖。外部 Skill 来源校验是锁、目录和本地树的归属校验，不是上游签名证明；用户修改过的来源需显式重新导入。
