# 2026-11-08 增量融合与验收

按用户批准的 [评估顺序](upstream-review-2026-11-08.md) 与 [实施计划](upstream-implementation-plan-2026-11-08.md) 实施。固定 SHA 和探针仍保留在评估记录中；本次只改变本地开发代码及新安装核心基线，不更改应用版本、不发布、不部署共享云、不替换已安装核心。

## 已落实的行为

| 阶段 | 结果 |
| --- | --- |
| 统计正确性 | DSH 按 seed、fork 父历史和消息身份确定归属，保留原有贡献账本；缺失、歧义或不完整历史延后处理。WorkBuddy 读取完整物理记录，异常时间不污染游标，失败读取保留重试。Codex flattened 旧模型桶迁移不重复发出 unknown 行；legacy Cursor fingerprint 不再把 ctime 当成新历史。修复仍以追加纠正行完成，不替换共享队列，保留缓存/Fast/Ultra Fast 等子集。 |
| 长同步 | HTTP 等待 120 秒后返回 202 与任务 ID，扫描继续持有现有锁；相同范围任务去重。认证后的状态查询和取消入口、Dashboard 同任务轮询及 Windows publisher 接续均已接入。账号或云同步偏好变化撤销云任务，服务退出终止扫描；SIGTERM 后最多等 5 秒再 SIGKILL。后台状态同样检查上传失败凭据，不能把失败当成已完成。 |
| 账号与配置 | Codex 刷新在 auth 文件锁内核对账号、refresh grant 和当前 revision；切号/登出/其他进程轮换后的旧结果不覆盖新登录。原生配置投影共用锁。Codex catalog 指向所选绝对目录，兼容旧指针清理和 UNC 边界。普通 live 配置写入解析软链接链并核对链身份、目标 revision；独立私有 credentials/store 路径保持拒绝重定向。 |
| 额度与原生目录 | Argon 独立周额度不覆盖 Gemini 周池，也不阻断普通 Gemini 5h 池。ZCode 手动模型须显式提供可验证输出预算，不猜 128k。Skill standalone Python bytecode 不再触发假更新，旧 hash 迁移保留新 registry 字段及真实源码/lockfile 变化。 |
| 定价 | Gemini 3.5/3.6/3.7/3.8 Flash 保留对应身份，CLI 与五份 edge 的匹配一致。3.6–3.8 introductory 价到 **2026-12-31T23:59:59.999Z** 为止，按历史事件时间判断；未知变体不套 Standard 价，过期结果不污染负缓存。 |
| 核心与插件 | 新安装 pin 与两个可选插件 SDK 为 **8.0.60**。核心保持独立二进制；实际 Linux 核心、两个插件构建/ABI 和合成推理链路通过。OAuth portal 元数据与 refresh recovery 状态文案可展示。 |
| 管理 | Requests 增加首字后生成/整段耗时两种口径；行、明细、导出和汇总采用同一选择。平均值为总输出÷总合格时间窗，短回复计入、生成窗下限 100ms，失败/取消/缺计时剔除。原生支持的 family 在健康检查内按选定 key 排除模型；wildcard 冲突和 ETag 失败保留状态。OpenAI 兼容组说明共享映射范围并跳转到现有映射编辑，不写核心忽略的 per-key exclusion。Claude 主会话/子代理 5m、1h、未托管选择按原生锁、revision、备份保存，env 优先。下载器仅对暂时 HTTP/网络失败追加两次有界可取消重试。 |
| 可选扩展 | Antigravity 会话浏览器新增 Insiders 只读根、同 UUID 独立身份和首个有效本地 workspace URI；已有 summary 标题/preview 读取保持。MCP Hub 新增独立调用方 key，私有文件只存 hash，token 创建时一次返回；app/server/tool 权限同时约束发现和调用，按 key 控并发、全局及每 key 等待队列最多 32 项、等待最多 60 秒，取消/撤销释放容量并重新检查权限。 |
| 手动余额 | 本地记录已观察到的 provider/source hash、USD/CNY 手动汇率及到期 credit；API 可分配多个批次，界面录入一个当前余额批次。按已知本地请求费用扣减并去重，未知价请求单独提示；一组 key 保留一个余额起点，再保存重置。保留历史不再覆盖起点时返回 `remaining:null/incomplete:true`，界面要求重新记录，避免已消费余额回升。全部批次已到期时可安全显示零。估算不会修改路由或停用账号。 |

额度账号备注、紧凑凭据视图和下载进度原先已存在，本次复用，不重复实现或宣称新增。Magpie bridge 已支持显式发现的已安装插件模型；本次没有新造 ACP 引擎。

## 验证

- 实际核心归档：25,368,081 字节；SHA-256 `34720cd10deef235481e80625e0c02dee934eefdd03dc8bc4f327156fa766211`。隔离 smoke **26 次上游调用 / 26 条记录 / 26 个唯一请求**；覆盖四协议 JSON/SSE、工具往返、连接复用、输出预算、gzip、取消 499、RESP 重启账本连续性、ETag 和密钥不入记录。日志 `/tmp/aitool-1108-core-smoke.log`。
- 固定核心源码 auth/translators/runtime/executor/thinking/handlers 回归通过；两个可选插件 race/C shared library 构建、semantic 实际加载/分类/显式绕过/SSE/工具/错误回退与停用、weekly 实际 ABI/重置顺序/缺失回退通过。使用 Go 1.26.10。日志 `/tmp/aitool-1108-core-source-tests.log`、`core-runtime-tests.log`、`semantic-host.log`、`weekly-host-final.log` 及两个 build 日志（均带同一 `aitool-1108-` 前缀）。
- 统计专项 130 项、配置专项 259 项通过/1 条件跳过、定价专项 100 项通过；新增修正专项 **84 项通过**。包括跨两轮同步、失败/追加/归属、软链接变化、切号、MCP 取消释放、余额历史轮转、缓存 env/revision 和 HTTP 202 的认证/去重/失败/取消。
- Node 24 最终串行全量：**4,836 项通过、12 条件跳过、0 失败/取消**（4,848 总计）；`node --test --test-concurrency=1 test/*.test.js`，日志 `/tmp/aitool-1108-node-final.log`。最后补入的余额 scope 冲突保护经 5 项专项复跑通过，拒绝写入后 store revision 保持不变。
- 浏览器：简中亮色 1440、简中暗色 390、繁中暗色 1440、繁中亮色 390，**48 张状态截图、52 次重复流程操作断言、0 脚本错误、无文档横向溢出**。32 处新正文/提示的对比度最低 **7.107:1**。速度口径/明细、余额汇率/到期/历史不足、key 范围模型排除/冲突/兼容映射跳转、缓存 env/revision、MCP 创建/复制/更新/撤销和 Argon 均使用合成 API 或临时目录真实模块验证。脚本 `scripts/acceptance/upstream-20261108-ui.mjs`，证据 [ui-evidence.json](../.impeccable/review/20261108/ui-evidence.json)。
- npm 打包 dry run：**803 个文件**，无代理核心、插件源码或插件二进制；没有发布或推送。
- Dashboard 全量 **165 文件、1,247 项通过**；复核修正后相关 **4 文件、69 项通过**。最终全量日志 `/tmp/aitool-1108-dashboard-final.log`。生产构建、TypeScript、copy/locale/UI hardcode/架构校验通过，简中/繁中 3930/3930 文案覆盖；保留既有大 chunk 提示及动态文案 key 未引用提示。
- 界面 detector 仅运行一次，结果 `[]`。独立复核要求 MCP 冲突后保留草稿重载、请求明细标明速度口径，两项已按一批修改并重拍四组状态；[独立最终修正评分](../.impeccable/review/20261108/finish-verdict.md)为 **resolved / remaining clear / ship**；原复核续跑因平台 50 张图片上限失败，由新独立复核员读取原报告并查看全部 48 张最终截图完成评分。FORM 的早期 unavailable 说明也已更正为局部扩展不适用 concept-seed，未虚构生成记录。[设计一致性记录](../.impeccable/review/20261108/design-conformance.md)已完成，独立文档员核对 66 项哈希、抽查 11 张原始截图；现有 DESIGN.md/design.json 哈希保持不变，既有文档与实现差异只记录，未迁移设计系统。结构化结果见 [verification.json](../.impeccable/review/20261108/verification.json)。

## 能力边界

Gemini 价格来自审核的 TokenTracker 固定提交 `42102e024e88`；本机无法连接 Google 官方价格页，本轮未独立核实官方 SKU 价格，来源字段如实标注。有效期限及历史定价已覆盖测试；过期后不继续套 introductory 价。本 fork 未部署五份 edge。

核心 `.codex-refresh/` journal 含敏感恢复 receipts。迁移/备份/恢复必须随 auth 目录保留其完整历史和私有权限，不能删 journal 后重放不确定的旧 refresh grant。核心源码覆盖合成恢复情形，没有触发真实账号的异常刷新。当前 core 对 Chat/Gemini 的 clean EOF 流截断仍未标为失败，此既有 smoke 限制继续记录。

本轮没有真实供应商登录、真实计费/额度验证、Windows/macOS 宿主运行或原生 Codex/ZCode/Claude 新字段执行验证。Windows publisher 验证的是源码契约，不能替代原生 .NET 构建/运行。Linux 插件产物只作临时联调，不进入 npm/native 包。

Antigravity 扩展针对会话浏览器的可读 metadata/Insiders；没有新增 analytics 根或解密独立 steps 数据库。agy ACP 上游仍需用户已安装插件/原生登录与实际 ACP 模型目录、工具 exactly-once、取消、resume 和双来源计量测试，因此保留为独立待验收阶段，不列入本轮已完成推理能力。

余额是当前本地模型价格下的估算，未知价格不扣减；历史覆盖不足时不估算缺失消费。它不是供应商余额查询。MCP 并发只约束 Hub 调用方，不宣称全代理推理并发限制。

## 2026-11-09 审查修正

账号状态失效统一撤销云同步任务，覆盖 JSON-only 登录、Cookie 更新和退出；本地扫描继续执行。后台同步状态轮询保留服务端错误码，`CLOUD_DEVICE_TOKEN_REJECTED` 仍触发原有凭据重新签发流程。MCP 调用方工具表使用无原型对象，`__proto__` 等合法服务器 ID 的限制在创建、保存、更新和实际调用时保持一致。

Codex flattened 模型桶迁移从用量队列的最后一条模型快照恢复增量基线，保留真实 unknown、缓存、Fast 和 Ultra Fast 子集，移除旧 alignment。后续同时间桶新增具名或未知模型用量不会重复计数或清零旧模型。读取限定到已打开队列的固定前缀；代理追加不影响修复，队列替换或基线缺失则保留游标供重试。Gemini Flash 到期判断同时移除 thinking 和组合 effort 后缀，五份 edge 定价块保持一致。

新增 14 项 Node 回归、2 项 Dashboard 回归。Node 24 全量 **4,850 项通过、12 条件跳过、0 失败/取消**；Dashboard 同步相关 **18 项通过**。TypeScript、生产构建及 copy/locale/UI hardcode/架构校验通过。日志为 `/tmp/aitool-five-fixes-full-node.log`、`/tmp/aitool-five-fixes-final-dashboard.log` 及同一前缀的构建/校验日志。
