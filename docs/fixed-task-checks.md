# 固定任务检查

Proxy → Requests 的“固定任务检查”只在展开后读取原生目标和本地历史。选择原生供应商组、确切密钥和公开模型，再预览并显式运行。预览不调用模型；每轮最多六次调用，支持一至三轮，每次调用超时可选 5/15/30/60 秒，可能产生真实费用。

预览会列出检查集版本、真实本地化到期时间、四项具体判定内容，以及每轮 1/1/2/2 次模型调用的上限。界面拒绝无法展示的未知检查集版本，过期预览不能运行。

四项固定检查是 1–64 平方数逗号列表、`(137 × 29) − 418`、`sum_numbers([17,25])` 工具与结果 42、`get_fixed_label("fixture")` 工具与固定标签。工具只执行上述两种本地运算，不接受任意命令、文件、网络或额外工具。回答必须符合固定内容及完整结束标记；不匹配是行为观察，不证明模型真假。

## 确切原生来源

公开核心 HTTP 推理接口不能像内部 Go SDK 那样固定某个认证实例。因此每次调用启动一个临时外部核心，只保留选定 native group/key/model 映射、原生代理设置及相同认证索引，使用私有临时配置、空 OAuth 目录和随机管理/客户端 token，禁用重试、bootstrap retry 和插件。其他密钥不进入该进程；不会替换已安装 binary、live config 或默认账号。

原生 v8 配置的 strong ETag、密钥索引、模型映射与目标摘要决定五分钟一次性预览。进入执行队列时再次验证 revision 和身份；配置变化会失败，不改用备用供应商。一次临时进程只接收一次推理请求，因此核心生成的原生 execution ID 可以绑定到该调用。实际 8.0.76 不保留客户端传入的 `X-Client-Request-Id`，不能用它假装建立计量身份。

## 后台状态与计量

最多四项排队或运行的任务跨进程共享执行锁。页面离开或切换表单不会取消服务器任务；返回后可刷新最近历史。运行响应丢失时预览在界面中仍被消费，应先查看历史，不重复点击 Run。取消停止排队任务和当前调用；服务关闭及 IPC 断线取消 worker 并结束它启动的临时核心。只在核心确认结束后删除其私有目录；异常清理保留目录供调查。

保存文件位于 `~/.aitool/proxy/fixed-tasks/`，文件权限 0600。仅保留有界的目标、时间、状态、每项是否匹配、原生执行引用、实际 response model、tokens、timing 和估算费用，启动新任务时保留最近 20 个既有终态任务，以及最多 4 个排队/运行任务；活动任务随后完结后，终态历史可达 24 个。API 返回最近 24 项。不保存 prompt、回复或工具参数；旧历史读取也只投影允许的事实字段。意外终止的服务器任务标为 interrupted；另一服务器拥有的活动任务只能从该服务器取消。

原生 RESP 用量按 execution ID 去重后交给已有 usage bridge 一次，并带上固定任务和调用引用。TTFT/TPS 沿用性能面板的实际计时合同；少于 100 输出 tokens、失败或取消不产生速度样本。显示请求与响应模型、选定来源验证状态、原生 provider/execution 和计时来源。已配置的价格通过共享 request-cost 按 response model 计算，遵循界面的币种设置；缺价格或用量保持 unknown。固定检查均有非空 prompt，核心的全零 receipt 不能证明免费调用，因此附 `usage_known:false`，共享费用估算返回未知；普通记录的显式零价格合同保留。

## 本地 API

所有读写接口均要求本地 token 鉴权。网页客户端发送 `x-tokentracker-local-auth`；已有的本地授权 cookie `tokentracker_local_auth` 也可携带同一 token，并接受同样的允许来源校验。目标目录只提供组/密钥索引和不透明引用，不导出原始 key 或完整认证索引。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/proxy/fixed-tasks/targets` | 原生目标与 strong revision |
| POST | `/api/proxy/fixed-tasks/prepare` | 带 revision 的目标预览 |
| POST | `/api/proxy/fixed-tasks` | 消费 previewId，进入后台队列 |
| GET | `/api/proxy/fixed-tasks` | 最近任务 |
| GET | `/api/proxy/fixed-tasks/:id` | 任务事实 |
| POST | `/api/proxy/fixed-tasks/:id/cancel` | 显式取消 |

目标变化为 409，缺原生 revision 为 428，队列/预览限制为 429，过期预览为 400。界面保留可用历史、就近显示错误并提供刷新；异步结果不会把旧 scope 的预览或结果贴到新目标上。

## 验证边界

实际核心脚本接受任务专用绝对临时 binary 路径，不改用户安装：

```sh
node scripts/acceptance/fixed-task-core-selection.cjs /absolute/temporary/cli-proxy-api
node scripts/acceptance/fixed-task-ui.mjs /absolute/temporary/cli-proxy-api
```

核心验收使用官方 Linux 8.0.76、两条原生测试 key 和 loopback 模型/工具 fixtures，验证准确选 key、原生索引、完整回答、工具往返、response model 差异、计量一次、缺失用量、HTTP 失败、后台取消、服务关闭和 IPC 断线清理。界面验收使用构建后的 Dashboard、实际鉴权本地 API、同一真实核心与隔离测试目录；截图只保留在本地 `.impeccable/review/`。

这些证据不代表真实供应商推理、真实账单、生产账号、macOS/Windows、物理手机或屏幕阅读器验收。详细测试数量、独立复核范围和提交记录见 [本轮实施记录](upstream-integration-2026-11-18.md)。
