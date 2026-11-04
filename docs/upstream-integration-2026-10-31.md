# 五上游整合实施与验收 — 2026-10-31

本轮依据 [固定快照评估](upstream-review-2026-10-31.md) 和 [实施计划](upstream-implementation-plan-2026-10-31.md)，完成适用的统计、核心、配置、额度及扩展候选。保留用户原有的 Docker、serve 启动和 Sessions 并发修改；应用版本仍为 0.1.0。本轮没有发布、部署共享云 edge 或替换本机已安装核心。

## 固定来源与范围

| 来源 | 本轮快照 / 基线 |
| --- | --- |
| TokenTracker | `a9ef316fbe58cf594dbefa7cdbfd5f71cfa212f1` |
| cc-switch | `e49d12a5f90b70107cc4e69b6621d2e218524890` |
| EasyCLIProxyAPI | `64677d4b0fd275cf3c397c0d4b965a91dfc99cf7` |
| CLIProxyAPI | `dbb706215a3afd2f0ea3c96482d4233856466caa` / v8.0.48 |
| Magpie | `1e15a7a3b971a3938e0b8c4f57c12fb97bfd9f0d` |
| Magpie community plugins | `622f950392a020de8800efa87fee4bb88a0e21f7` / WorkBuddy 0.2.6、Fingerprint SDK 0.2.0 |

评估读取六份 compare 的 611 条提交清单并聚焦相关模块。Magpie 和插件的 aggregate 文件清单达到 GitHub 300 项上限，不据此声称逐文件全量审阅。协议适配和界面借鉴按 AiTool 的现有架构实现，归属见 [第三方声明](../THIRD_PARTY_NOTICES.md)。

## 核心、统计与定价

- `core-version.txt` 固定 v8.0.48；升级安装仍走既有外部二进制流程。
- 请求明细保留缓存 TTL、工具调用、媒体、图片设置、分轮计数、服务等级、速度、地区和上游费用等有界字段。零值保留；图片提示词和正文不进入结构化明细；这些字段不增加账本 token。请求页分别呈现供应商费用与本地价格估算。
- Codex 会话估算与账本共享累计 total、reset sentinel 和去重语义；没有时间戳时保留原 signature 去重。只失效受影响的 Codex 文件缓存，原生 fork 父链、分页、压缩同源和未解析父链的延迟重试机制保留。
- Qoder 新旧摘要按有效时间选择，修正百分比量纲与桶比例，处理零额度和空窗口；订阅及附加额度继续分开。
- ZCode 支持 `CREDIT_LIMIT`、旧版登录附属额度和只读另一地区数据；last-good 缓存按账号、地区、套餐/团队隔离。过期 reset 窗口剥离，401/403 保持重新登录提示。
- Kimi 兼容月度 code 兜底、camelCase/snake_case、秒/毫秒 reset 和旧周/月列表。月 total 优先，code 只在 total 缺失时使用，两者不相加。
- 增加 15 个 curated 模型条目，并补齐 edge 缺项与变体；五份 edge 镜像保持一致。proxy 的 models.dev 价表仍独立，镜像修改没有部署到上游服务。

## 配置、官方账号与额度

| 入口 | 最终行为 |
| --- | --- |
| 供应商切换 → OpenCode | 导入、编辑、保存、诊断和模型发现共用 V1/V2 字段解析。显式 `meta.opencodeConfigFormat` 优先；原格式字段为空时兜底另一格式。原生 OpenAI/Anthropic/Google package 使用默认端点，openai-compatible 必须填写 URL。保留另一格式的配置与外部编辑冲突提示。 |
| 额度页 / 原生额度视图 | WorkBuddy CN 与 AI 分别显示、分别 opt-in，旧偏好兼容迁移；迟到响应不能重新带回已关闭的池。macOS 模型、设置、快照和视图同步更新。 |
| 供应商切换 → MCP | 每台 server 可选择 shared/direct。direct 保留客户端原生投影并从 Hub 列举、调用和连接池排除；切换后关闭旧共享连接。客户端原生命令可在实际线程目录启动。 |
| 供应商切换 → DSH | 最小投影同时管理 Web/Desktop；headless/acp 只在已存在时处理。全部文件先预检，使用原生锁、写前恢复副本和逐文件归属校验；失败只回滚本次仍拥有的内容，保留外部编辑及恢复证据。 |
| DSH 官方账号卡 | 显式 PKCE 登录、取消、余额/赠金查询和退出。issuer 固定 `platform.deepseek.com`，回调校验 state/code；凭据使用原生 v1 grant/device 记录。状态读取只查本地，余额查询不改当前登录，退出保留其他 refs/records；失败原因在后续状态刷新后仍可见，提供重新登录提示。 |
| Claude 官方账号切换 | 大 Keychain 凭据经 stdin 交给 Swift Security API，避免凭据进入 argv；raw 数据上限 4 MiB。mise shim 通过无 shell、home cwd、5 秒超时解析实际 CLI。 |

这些流程沿用 revision、最小投影、备份、锁和冲突恢复。DSH 存储为 `~/.dsh/.credentials.yaml`，支持 `DSH_HOME` 覆盖；官方授权成功前不会替换账号 grant。

## 本地扩展

### WorkBuddy AI 免费窗口

代理的扩展面板增加 `deepseek-v4.1-flash` 与 `-sg` 的共享窗口。成功请求按 prompt + completion 观察用量，缓存输入已包含在 prompt 内，不重复相加。范围按账号、企业和 key 哈希隔离，状态位于 `~/.aitool/proxy/extensions/free-window-*.json`，不保存拒绝正文。

本机约 1e8 token / 日的窗口是观察估算，不能代表其他机器上的剩余额度，也不会阻止请求。含有效日期与时区的供应商 429 建立实际 reset；无日期的 429 显示 reset 未知，不编造恢复时间或额度。流式观察保留原 SSE 字节。

### Skill 更新与依赖

更新前检查源指纹；锁文件和 vendored 源码仍计入修改检测。`node_modules`、`.venv` 等运行产物按目录身份识别，更新时 rename 到新目录，保留内部链接且不执行安装脚本。Skills 列表显示保留依赖数量。

更新后的旧源目录保留在 Skill `update-recovery/` 中，运行目录已迁入当前版本，因此它不是源加依赖的完整旧树副本。显式 Shared Skill 的完整恢复副本仍执行原来的树、链接和大小校验，不用源指纹替代完整性证明。

### 本地工具 → 模型指纹

`/local-tools` 提供选择客户端 key、加载模型、选择协议/并发、开始、取消、参考库更新、历史和 JSON 导出。每轮显式发送三条数字挑战，可能消耗对应渠道额度；候选概率仅在参考库中分配，不能单独证明模型身份。

SDK 0.2.0 随完整 MIT 许可证保存。参考下载限制域名、重定向、块/压缩大小及解压上限，并校验 SHA-256。页面和状态读取不刷新参考库；开始检测时仅在缺少缓存时下载。取消信号贯通下载和推理。

证据位于 `~/.aitool/proxy/fingerprint/`：样本字段采用 allowlist、文本有界，选中的客户端 key 在即时状态、错误、评分和导出中脱敏。历史最多 20 轮且持久化不超过 8 MiB，超出时淘汰较旧轮次。检测响应可能包含非数字解释文字，属于显式数字挑战的响应，不是读取用户会话；证据不自动上传。参考库 SHA 与路由配置变化记录用于判断本轮是否仍可评分，不能证明代理后方账号一直相同。

### 本地工具 → Agent 活动

活动页读取有界的原生日志尾部，返回来源、会话/项目、更新时间、工具名称及明确状态。等待审批、停止和完成取自日志事实；stale 只表示近期没有日志更新，不推断进程停止。扫描限制根目录、文件数量、尾部字节与行数，并重新核对打开的文件身份；不输出 prompt、参数、结果，也不写用量队列。打开会话继续使用只读、revision 校验的现有阅读器。

### 状态与外观

服务状态页补 Devin/Factory 官方来源，沿用 timeout/unknown 表达。设置页在现有外观系统内增加绿色、蓝色、铜色 accent；本地壁纸经浏览器缩放后保存在 IndexedDB，不请求远程图片。读取区保持不透明，保存失败保留原壁纸，初始异步读取不能覆盖后续选择。

新增用户文案进入 `copy.csv` 和 locale 校验，繁简中文已覆盖；其他 locale 可使用既有 English fallback。管理页沿用共享导航、表单和移动端布局，没有对会话返回列表强制滚动复位。

## 已覆盖项与排除

OMP 扫描/归属、Kimi 模型选项、Claude 基础多账号、原有 Hub/Skill 恢复、Codex 子代理和 TOML `[[...]]` 解析已有实现。通过现有 `session-analytics-omp`、`provider-switch`、配置/编辑器回归对照，未重复接入第二套统计或表单机制；没有声称新增独立 IME 实机测试。

不引入自动签到/领取赠金、WorkBuddy 开场改写或拒绝过滤、正文遥测、会话删除器、替代网关、发布/SEO/赞助流程。云自动同步保持默认关闭，未新增正文上传。

## 验收证据

Node 24.22.0 下已执行：

| 验证 | 结果与边界 |
| --- | --- |
| 后端全量 `npm test` | 4,622 项，4,610 通过、12 项平台跳过、0 失败。 |
| Dashboard 全量 | 159 文件、1,212 项通过；使用 `--maxWorkers=2 --minWorkers=1` 稳定并发。默认并发曾使两项未修改的时限测试失败，降低并发后完整重跑通过。 |
| 后端最终定向回归 | 统计、配置、扩展、MCP/Skill 并发等 65 项通过；证据脱敏与持久化边界补充后扩展 8 项通过，未将重复运行机械相加。 |
| DSH 失败恢复回归 | 独立审查指出终止登录错误被状态刷新清除；修复后 2 项 dashboard 回归通过，分别覆盖有/无供应商错误原因及重试清除旧错误。 |
| 类型、构建与约束 | 严格 TS、dashboard 生产构建、copy/locale、UI hardcode、architecture guardrails 与 `git diff --check` 已通过。 |
| 连续两次真实 CLI sync | 隔离 HOME 中首轮解析 1 文件并计入 42 tokens；第二轮解析/新增均为 0，queue 只有 1 条，无 device token、未上传。 |
| 实际 v8.0.48 release smoke | Linux amd64 包大小 24,559,892 bytes；SHA-256 `095c46e7165842cf563f9665be86cf24a29ba94e57ab9bd67588fe5cc4c7125c`。独立目录通过 chat/Claude/Responses/Gemini JSON、SSE、工具、gzip、截断、取消、RESP、ETag 与账本验收：26 个唯一请求 / 26 条记录。 |
| 实际指纹参考下载 | builtAt `2026-10-27T05:02:50.758637+00:00`，64 模型；3,752,493-byte detector 校验/解压成功，SHA-256 `9ac93e5e580f5bac887f97a20bfae15d0a3ad08c6372e4b3552fce6708078a80`。真实渠道采样尚未执行。 |
| 浏览器批量验收 | 隔离后台与 synthetic API fixtures 驱动真实 UI；最终复拍 18 个桌面/390px 移动端、繁简中文、亮/暗状态，0 browser pageerror、0 document 横向溢出。涵盖空/加载/错误/取消/导出、DSH 操作及终止登录失败恢复、V2 冲突、MCP direct、活动、用量、壁纸重载与保存失败。 |

浏览器复跑脚本为 `scripts/acceptance/upstream-20261031-ui.mjs`，默认目标 `http://127.0.0.1:17860`；应搭配 `autoStart:false`、`--no-sync` 的独立 HOME 使用。脚本会写合成 provider fixtures，不能对真实账号环境运行。截图清单以 `.impeccable/review/acceptance.json` 为准，目录中其他旧截图不是本轮证据。

独立 Impeccable 完成审查查看了全部 17 张初始截图并给出 `fix`：DSH 登录失败说明被状态刷新清除。单批修复并重新构建、复拍后，同一审查者查看 18 张有效截图，将这项修复评分为 resolved，最终 `ship` 的范围是该修复的复审，没有将其表述为新一轮全界面审计。原审查中其他所列元素均为 match。原始审查和复审分别保存于 `.impeccable/review/upstream-20261031-review.md` 与 `upstream-20261031-verdict.md`。

检测器已执行一次；唯一 advisory 是旧样式中的 bounce easing，保留原有动画，不借本轮修复无关设计文档漂移。独立 documenter 已核对共享控件与外观实现，仅向 [DESIGN.md](../DESIGN.md) 合并新增 accent/wallpaper 的规范 token 和使用规则，并创建 [.impeccable/design.json](../.impeccable/design.json) 保存对应 ramps/片段。原有设计文本与实现保留，已有中性色/圆角描述漂移单独记录而不修复。父线程直接解析 YAML/JSON、核对 12 个颜色及组件引用与实际样式一致；比较证据保存为 `.impeccable/review/upstream-20261031-documentation.md`。

## 实测限制

真实 DSH/WorkBuddy/ZCode/Claude 账号、供应商实际额度和付费推理未调用。macOS Security/Keychain、Swift 完整编译以及各原生客户端完整构建没有在此 Linux 环境实测；相关路径由模拟协议、原生源码/契约回归覆盖。浏览器 synthetic 数据验证交互与错误恢复，不作为真实登录、模型身份或实际余额证明。

本轮改变了安装基线并验证独立核心，未替换用户正在使用的核心。测试与截图的 `/tmp/aitool-1031-*` 日志属于本地临时证据，后续可能清理；源码测试和验收脚本可重跑。
