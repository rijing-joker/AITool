# Antigravity 会话性能

「会话」页的来源筛选包含 Antigravity。统计读取既有 CLI、IDE、Insiders、显式 T3 ACP 和 AiTool 托管目录的 transcript 与原生 SQLite metadata，不调用账号、额度或模型服务。CLI 正文阅读仍在独立「CLI 会话」页。

详情中的速度按原生调用输出 tokens 除以起止耗时计算，包含首响应等待，并保留现有会话速度的门槛：调用已完成、至少 200 输出 tokens、有效耗时至少 1 秒。该值是加权观察速度，不能当作纯解码速度或供应商性能排行。首响应等待取原生开始至首个可见内容的平均时间，单独显示其样本数；短输出可以有等待样本而没有速度样本。

`CortexStepMetadata` 的 1/6/7 字段分别提供开始、首内容和完成时间，9.11 的 response ID 与 step 顺序归并一次调用的跨 step 输出。最新 transcript 的 `PLANNER_RESPONSE` / `DONE` 是完成凭据；缺失、倒序、失败、取消、模型冲突或未完成的最终快照不会制造速度。未知时间显示「—」，不变成零。原生 response ID 仅在本次扫描中使用，不写入 sidecar。

原生 usage/model 与贡献账本及正文读取共用 generation decoder：具体 field-21 模型优先、已核实角色别名保留、未知模型 ID 不猜测。会话 sidecar 使用与账本相同的独立 text/reasoning token 列；正文读取器的 output 包含 reasoning，因此比较时要用对应总和。重复 step 快照只采用最新记录；速度按 response ID 合并，usage 仍保留原有逐完成 step 合同。数据库缺少 usage 的历史会标记不完整，本消费者不把文字长度估计伪装成原生用量。

日期筛选将原生调用性能和同一完成 step 的用量一起按分钟 bucket 裁剪；会话活跃时长仍按事件时间独立计算。没有可证明的供应商/账号身份时保留未知，原生样本不加入 Proxy 供应商排行。编辑和重试结果尚未提取，界面会说明这一能力限制。

汇总速度的说明由实际参与计算的样本决定：全部为原生调用时显示原生方法，全部为其他工具时显示既有估算方法，两种样本同时参与时明确说明混合计算。没有有效速度样本的行不改变汇总的方法。帮助弹层说明原生性能的日期范围，以及其他工具可能保留的全会话范围。

## 读取、缓存与隐私

`antigravity-session.js` 注册于 session analytics，sidecar v35 重建派生数据，不重置或修改既有贡献账本。共享 discovery 保留物理/逻辑身份：原生 UUID 的 CLI/T3 副本选择一次，Insiders 独立，同名非 UUID 目录保留路径身份。每次读取重验 root、transcript、DB/WAL/SHM/journal 和 summary 路径；外部 symlink、失效根目录、途中 revision 变化与部分 JSON 均拒绝提交缓存，重试保留最近完整快照。

读事务使用私有临时 DB/WAL/journal 副本，SQL 查询与读锁不创建原生 WAL/SHM；临时目录 0700、文件 0600，成功或失败后清理。复制总量每会话最多 512 MiB，transcript 最多 128 MiB / 200,000 条物理记录 / 100,000 个 step。SQL materialization 前检查总计不超过 100,000 行 / 24 MiB 二进制 metadata，查询输出上限 64 MiB，传递 15 秒查询预算（共用 reader 的 Node fallback 未单独验证超时中断）。transcript 按物理 JSONL 流读取，每行只保留类型、状态和时间，正文及参数立即丢弃。

缓存 revision 包含文件身份、纳秒时间和 companion presence；SQLite 自身更新的 SHM 读锁标记只检查身份/大小，实际内容由 DB/WAL 检测。summary 只读已识别 schema 的 title/workspace 字段；未知 schema 不生成标题。无 prompt-derived 标题，没有默认账号发现、网络请求或会话正文上传。

## 复现与验证范围

`node --test test/antigravity-performance.test.js test/session-analytics-antigravity.test.js` 验证原生二进制 timing、SQLite/WAL、跨 step、两轮账本 sync、原生/T3/Insiders、日期与 per-model consumer、revision 冲突、私有副本清理及未知 schema。`node scripts/acceptance/antigravity-performance-ui.mjs` 验证已构建 Dashboard 与真实本地 analytics API。

原生 timing 合同来自固定 Magpie snapshot `81c666e1c23ec2ca550bd404a0d7891a862569c6` / timing change `1549ccf7436f`；模型与 usage 沿用 A1 合同。测试在 Linux Node 24.22.0 上使用 native-format fixtures，未冒充真实账号推理、实际平台客户端或物理手机验收。全量测试、界面复核和平台限制见 [实施记录](upstream-integration-2026-11-18.md)。
