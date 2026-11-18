# 2026-11-18 模型价格证据

本次读取官方公开文档，未查询用户账号或发布 hosted edge。金额为 USD/百万 tokens；Qwen4 的 bare ID 是 Singapore International API 等价估算基准，其他地域/Batch 不沿用该基准作为实际账单。

| SKU | input | output | cache read | 5m creation | 1h creation | 范围 |
| --- | --- | --- | --- | --- | --- | --- |
| Gemini 4 Hydrogen | 1.5 | 7.5 | 0.075 | 无每-token write 价 | — | 四 effort 同价；不包含按时缓存存储费用 |
| Muse Wonder 1.0 | 4 | 20 | 0.2 | 无 write 费 | — | 六 effort、300k/1M Max Mode 同价；Full 是独立 SKU |
| Qwen4 Max | 1.5 | 4.5 | 0.075 | 1.875 | 3 | Singapore International、thinking/non-thinking、输入≤1M |
| Gemini 4 Carbon | 2→4 | 10→20 | 0.1→0.2 | 无每-token write 价 | — | Intro 至 2026-11-30；2026-12-01 标准价 |

Ali 其他地域的官方美元价同时列为 1.413/4.24/read 0.071/5m 1.767/1h 2.827，证明地域差异实际存在。未把 CNY 表以任意汇率转换成 USD；Batch File/Batch Chat 的优惠也不混入普通请求。未核实的 SKU、Orchestrator 模式和独立 g1-pro 保持 unpriced，明确 exact 或 per-generation field-21 证据可以进一步解决。

固定上游的 role/model 规则和价格是线索，以下本次原页和内容 SHA 是独立核对依据。页面保存于临时证据目录，仓库只保存事实与公开链接，不提交页面副本或真实凭据。Cursor/Hydrogen/Muse 初次获取于 03:41 UTC，Carbon/Ali Qwen/models.dev 于 03:53–03:54 UTC，补充 Ali USD cache 表于后续核对；均为 2026-11-18。

| 页面 | 内容 SHA-256 |
| --- | --- |
| [https://cursor.com/docs/models/gemini-4-hydrogen](https://cursor.com/docs/models/gemini-4-hydrogen) | `aa3c4e24363cf480879c7017ce23777998543ab02e4c74b1a1cafda3794331f5` |
| [https://cursor.com/docs/models/muse-wonder](https://cursor.com/docs/models/muse-wonder) | `e8a89d7884debd2ef3a52efbd367c8d01b84050338d39a26c107ef7882d4f09c` |
| [https://cursor.com/docs/models/gemini-4-carbon](https://cursor.com/docs/models/gemini-4-carbon) | `5582966e31b5cef863d8b078400d0c52d545d62cc315e5b54e0ff71672b18391` |
| [https://www.alibabacloud.com/help/en/model-studio/qwen4-max](https://www.alibabacloud.com/help/en/model-studio/qwen4-max) | `ce87ba8b6c8133b1439bf7de1c51a84737a27d047cbf5fd76564473008323e75` |
| [https://www.alibabacloud.com/help/zh/model-studio/explicit-cache-qwen4](https://www.alibabacloud.com/help/zh/model-studio/explicit-cache-qwen4) | `c2b85b5d7353577fb4d366706004ae5167f2637b61d375f2bb5f422ab0ed99e5` |
| [https://www.alibabacloud.com/help/en/model-studio/model-pricing](https://www.alibabacloud.com/help/en/model-studio/model-pricing) | `0e71e68732d76cfaa77c20e04470579ac02c6fe3a69194469761cd99aa2e40de` |
| [https://models.dev/api.json](https://models.dev/api.json) | `cdd7faff122d7dd6b2a1e5c49747fb6e59ad01a80a1796c7e5fe23fda169d866` |

models.dev 快照 6,734,036 字节。`scripts/acceptance/models-dev-snapshot.cjs` 经真实 fetch parser/isolated store 得到 1,969 个模型，Hydrogen maker 为 google、Muse 为 meta、Qwen4 当前 winner 为 vercel；其价格与官方参考一致。本次只写临时 store，没有把静态 curated 值塞进 live index。maker 自己的 canonical 声明优先于较新的 reseller 声明；同 evidence class 继续取新 release。未验证的外站不能声明另一 maker 的 canonical 价格。

复现：`node scripts/acceptance/models-dev-snapshot.cjs /absolute/path/to/downloaded-models-dev.json`。价格 API 继续按现有 TTL/revision 刷新；未改用户的现有缓存，也未部署 hosted 服务。五份 edge 已保持同一价格/别名逻辑，并对给定 row 的 1h marker 同价计算；本次没有更改 hosted schema 或证明其 SQL 查询能取得所有 native timing/cache marker。
