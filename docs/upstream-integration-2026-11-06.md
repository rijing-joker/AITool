# 2026-11-06 增量融合与验收

按 [固定快照评估](upstream-review-2026-11-06.md) 和 [实施顺序](upstream-implementation-plan-2026-11-06.md) 落实推荐主线。上游 SHA 沿用评估快照；应用版本不变，不发布，不替换已安装核心，不操作真实账号。

## 已落实

| 阶段 | 行为 |
| --- | --- |
| 统计 | ZCode 兼容 providerId，保持镜像排除与 native usage 历史边界；旧库按消息身份增量回填。Cursor CSV/队列保留零 Token 请求和纯缓存行。Codex 保留 observed 模型与 unknown 桶、无版本 model buckets；旧合并行纠正后第二轮无追加。重建传递 schema/归属策略，Fast、Ultra Fast、cache 子集保留；轻量后台不主动重发整段旧历史。 |
| 核心 | 新安装 pin 为 **8.0.58**；两个可选插件的 SDK 同步。外部核心仍独立运行；安装 pin 不替换用户已安装版本。新增显式 smoke 开关验证 remote compaction v2 JSON/SSE 和客户端 tool_search。 |
| 额度 | Antigravity SUBSCRIPTION_REQUIRED 回退官方模型额度；真正认证失败保持独立。Gemini/Kiro/Copilot/Devin 使用凭据范围 last-good，账号变化、认证拒绝、过期窗口及不可验证身份不继承旧快照。Devin 凭据与文件 revision 从同一打开文件读取；scope 变化拒绝旧请求写入，兜底使用请求结束时间。 |
| OpenCode/DSH | setCacheKey 转到 v2 compatibility.supportsPromptCacheKey，保留显式 false。DSH headless 对托管 refs 恢复 credentials 插件，保留用户显式选择；目录选择、provider/MCP/Skill、账号 manager、启动环境跟随选定根。 |
| Cursor | 本地 Connect/Disconnect、PKCE、短期内存 verifier、会话 API 验证、0600 access token 文件；额度与独立 sync 复用。取消/失败保留旧连接，失效连接不切到另一账号；跳过加密 safe-storage 值。连接 API 的读写都要求实际本地授权。 |
| Claude | 当前自定义后端显示 native-config 来源及主机说明，引导到供应商配置查询后端额度；保存的官方账号仍独立查询。此项不推断历史调用后端，也不重算历史费用。 |
| WorkBuddy/MCP | 登录页使用与请求一致的 5.9.3 版本，支持国内企业微信入口；Proxy 额度复用 paid/free 明细，保留套餐、额外 credits、钱包和可用合计。无 PackageCode 的旧 summary 继续兼容。MCP 命令支持 HOME/USERPROFILE 路径引用和 ~，SSOT 原文不变；凭据引用保持原生表达或调用时内存解析。认证拒绝显示通过客户端登录。 |
| 搜索 | CLI Sessions 增加默认关闭的本地 FTS5 索引，可开启/更新/停止/关闭删除；索引及查询在 worker 执行。用户/assistant 可见正文每条最多 20,000 字符，跳过 injected、thinking、工具字段；最多 50,000 会话、256 MiB 索引、200 会话结果。中文/代码子串、摘录和阅读器高亮定位；查询重查源和 fork/page revision，变化或越界不返回旧摘录。异步查询显示加载状态，暗色阅读器正文与高亮采用可读的颜色配对。 |
| 管理 | 路由逐 Key 显示唯一匹配的用量流备注；摘要身份和重名保护保留。IP history 存储失败不阻断检查；社区统计弹窗打开时挂载。Skill 显示 Manual only、自有备注、现有 GitHub 来源新增 Skill，提供安装/忽略，备注保留跨更新。Grok Build 增加当前配置终端入口；Grok 4.7 预设和裸 ID/Build Fast 定价同步，五份 edge 保持一致。 |

## 验收证据

- 真实核心 8.0.58 归档 SHA-256：5464690978dee3d5f1f1d7975f3630e0364573b1033829f476dcb09dfad89272，与 release checksums 一致。扩展 smoke **29 次上游调用 / 29 条记录 / 29 个唯一请求**；四协议 JSON/SSE、工具往返、连接池、输出预算、压缩、取消 499、RESP 重启连续性、ETag、remote compaction v2 和客户端 tool_search 通过。全部为独立目录和本机合成服务。
- 插件：Go 1.26.10，两模块 race/C shared library 构建通过；weekly 的实际 ABI/重置排序/缺失和关闭回退通过；semantic 实际加载、显式绕过、SSE/工具、递归/错误/超时回退及停用通过。源码/SDK/产物不进入 npm/桌面包。
- 固定核心源码 executor、auth、Responses 翻译、Claude↔Gemini 和 clienterror 回归通过，覆盖拒绝/501、工具搜索、压缩回放及签名等专项。
- Node 24 最终全量：**4,746 通过、12 条件跳过、0 失败/取消**（4,758 总计）；命令 `node --test --test-concurrency=1 test/*.test.js`，日志 `/tmp/aitool-1106-node-final-serial.log`。本地 API 授权、缓存和查询 revision 专项也通过。清理了两条重复测试；并发补跑曾出现 Cline 追加失败断言、notify marker 和设备 Token 用例的间歇失败/超时，相关独立复跑与最终串行全量均通过，未改这些业务模块。
- Dashboard 全量：**163 文件、1,239 项通过**；异步搜索加载状态修正后相关 **8 文件、122 项回归通过**，最后的阅读器颜色修正后 **2 文件、35 项回归通过**。生产构建、TypeScript、copy/locale/UI hardcode/架构校验通过。构建保留现有大 chunk 提示，copy 校验有动态文案键的未引用提示，均不影响通过。
- 隔离回归覆盖中文/代码及两字符搜索、源变化失效、关闭删除、读写授权、账号/认证/reset、headless 选择、缓存键显式 false，以及 Codex 桶升级和第二轮零追加。
- 浏览器验收：简中亮色 1440、简中暗色 390、繁中暗色 1440、繁中亮色 390，**36 张截图、0 个页面脚本错误、无文档横向溢出**。确认每种组合有真实搜索摘录、阅读器定位、关闭删索引、Cursor 菜单/重连错误、Skill 备注保存和 MCP 登录状态。会话模块使用临时目录中的合成日志，供应商 API 使用合成响应，不访问真实账号。
- 界面证据位于 [ui-evidence.json](../.impeccable/review/20261106/ui-evidence.json)，源码/截图 SHA 保存在同目录 `source-evidence.json`。首次完成功能界面的 16 个目标只跑一次 detector，结果为 `[]`；随后按独立复核修正阅读器颜色，遵循工作流未重复 detector。四组 reader 实测正文/命中对比度：暗色 **14.52:1 / 8.15:1**，亮色 **18.79:1 / 15.90:1**，浏览器均断言 ≥4.5:1。
- [独立界面完整复核](../.impeccable/review/20261106/finish-review.md)发现一项暗色阅读器可读性修正；已修正并重拍全部 36 个状态。[最终修正评分](../.impeccable/review/20261106/finish-verdict.md)为 **resolved / remaining clear / disposition ship**，范围是该唯一修正项及其引入的回归。原复核续跑两次因服务资源错误失败，最终由新的独立复核员读取原报告后评分；保留 capture-review.md、完整复核与最终 verdict。
- [设计一致性记录](../.impeccable/review/20261106/design-conformance.md)已完成，独立 documenter 核对源码/文案/截图的 56 项 SHA 与 36 张 PNG 尺寸；现有 DESIGN.md 与 design.json 哈希不变。既有灰阶映射、控件/card 描述和文档格式差异只记录，没有顺带迁移设计系统。[结构化验收记录](../.impeccable/review/20261106/verification.json)汇总最终次数，完整日志位于 `/tmp/aitool-1106-*.log`。
- npm 打包 dry run：798 文件，无代理核心、插件源码或插件二进制；没有发布、推送或部署。

## 能力边界

本轮没有完成真实 Cursor/WorkBuddy 登录、真实额度或 OpenCode 请求验证；Windows/macOS 原生宿主和对应插件平台构建未在 Linux 实测。

Claude 说明针对当前 native 配置，没有建立历史后端来源账本。Skill 新增发现覆盖现有 GitHub 来源；通用 Git/本地 folder 的持续来源模型仍按需扩展。Kimi/Qwen/Mistral/Genesis 的额外预设未统一替换现存目录或用户卡片。

当前 Antigravity 已利用 conversations DB 的 gen_metadata 辅助 transcript 提取；独立 steps 数据源仍需实际 schema fixture 与 JSONL/core 去重对照。本轮没有新建第二套账本，也没有读取加密正文。

FTS 是可删除的本地正文索引。它有文本/库容量上限，仅在显式开启/更新时维护；不进入分析队列、上传或配置备份。关闭先终止相关 worker，再删除数据库与 sidecars。日志变化后旧结果失效，需要更新索引。

Grok 固定价表达短上下文估价，不从半小时总量猜长上下文档。五份 edge 已同步，本 fork 未部署共享服务。
