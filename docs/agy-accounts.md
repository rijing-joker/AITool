# AGY 默认登录、保存账号与 Windows 后端

Provider Configs → Antigravity CLI 的账号面板管理保存账号，并明确切换单一原生登录。保存账号与查询额度不等于切换实时登录；删除保存副本也不会登出 CLI。这里的账号不属于独立 ACP 上游的运行目录。

## 平台与范围

macOS 保留原生 Keychain 兼容路径：service `gemini`、account `antigravity`，值使用 `go-keyring-base64:`。Windows 实现使用正式 Credential Manager 的 `CredReadW` / `CredWriteW`，固定 target `gemini:antigravity`、generic 类型和 Local Machine persistence。值是裸 UTF-8 JSON，最大 **2,560 字节**；不把 macOS 前缀写入 Windows。

超过 Windows 上限时仅精简 `id_token`，从其已保存 identity 保留 `id_token_email`，并继续保留 token、auth_method 和原生未知字段。精简后仍超过上限会在原生写入前拒绝。写入核对使用实际编码再解码后的对象，避免将精简后的原生值误与完整 JWT 的存储指纹比较；完整已保存 identity 可以继续保留在私有账号文件中。

**Windows 生产能力仍关闭。** 当前没有 Windows 实机、正式凭据样例或原生并发/锁/崩溃验证。`createAdapter({verifiedWindows:true})` 仅用于明确注入的验证场景，管理 API 不接受开启此门禁的参数。面板会显示“待实机验证”，保存账号的额度查询与删除仍可使用。代码/fixtures 完成不代表 W1 的 Windows 原生验收完成。

账号文件 `agy-accounts.json` 按 Provider Switch 配置环境隔离，manager 不再保留首个环境的 singleton。更换环境会关闭旧 manager、取消其登录和在途请求，并阻止排队的原生操作继续启动。自定义 Gemini 目录不能接管默认原生登录；保存账号仍属于其独立环境。跨进程或外部修改检查文件 inode、时间与内容强版本；凭据保存最多 4 MiB、64 个账号。API 的保存/删除/登录请求使用当前 scope/store 版本，原生切换与 capture 还要求当前原生登录指纹。

## 写入与恢复

原生值只通过受控的系统程序传输；密钥不出现在 argv 或原生诊断输出中。Windows bridge 的 named mutex 串行化 AiTool 写入，比较原值后调用正式 API，再读取核对。它不宣称未验证的原生 CLI 也参与这把 mutex；原生客户端并发写入的互操作仍是 Windows 门禁的一部分。macOS 使用已有系统 security 路径。所有 AiTool 配置环境共用默认登录的事务锁，独立账号库不会产生多个“默认登录”。

写入前先保存可识别的当前账号、私有恢复记录、原值和目标值；未知格式不会被静默覆盖或创建明文 unknown-login stash。完成后将实际原生指纹关联回保存账号。出现结果不确定、外部登录变化或保存失败时保留恢复记录。

恢复要求新鲜的 journal 和原生指纹：原生值仍为写前状态时结束未提交操作，已为目标状态时完成保存关联，外部新登录则拒绝覆盖。用户也可在受保护的确认中明确保留当前登录并结束恢复记录，这只移除恢复副本。属于其他配置环境的记录要求回到原环境处理。原生读取不可用时仍显示保存账号与恢复记录，原生操作保持禁用。恢复不会重新执行已经核实的原生写入。

账号库和 journal 在原子改动前 flush。Unix 文件/目录使用 0600/0700；Windows 写入前通过当前用户 SID 的受保护目录 ACL 限制继承。Native PowerShell/security helper 有有界输出/超时、按所属 manager 跟踪的关闭清理和退出清理。超时或输出越界先终止 helper，必要时升级强制终止，并等待 close 确认退出后才让操作返回、释放事务锁；manager 关闭也等待此确认。关闭意图阻止新的排队操作，已中断的原生写入通过 journal 恢复。Windows ACL、helper 终止及正式 keyring 的物理验证仍待实机。

## 登录、额度与隐私

Google 登录继续使用固定官方 OAuth、PKCE 与 loopback 单次 callback。十分钟预算包含等待和保存；取消或范围变化阻止迟到结果写入。旧 flow 的取消不会取消新 flow。授权只添加保存账号，不启用推理 API，也不替换原生登录。状态读取不会探测 CLI、联系 Google、发起登录或写原生凭据；在已支持的平台，状态可读取 keyring 并更新已识别的私有保存副本。

额度使用所选保存账号的 token。刷新、401 重试和失效标记都只写该环境的保存副本，原生登录保持不变；失效后状态不会用旧原生副本覆盖已刷新/失效状态。额度和删除完成只返回新的本地 inventory，不为此读取实时 keyring。未知身份需要明确 capture，经官方 userinfo 验证 email/sub，再次核对原生值和保存版本。

所有账号 API 要求本地鉴权并使用 no-store。响应只返回身份、可用性、强版本和恢复 metadata，不返回凭据、journal 原文或系统诊断。账号库/journal 不进入配置可携备份、analytics 或云同步。界面遵循已有隐私显示、账号选择及受保护的删除确认；原生操作同步锁定，错误保留数据并提供重新载入。

## 已有证据与待验收

Node 24 隔离测试已覆盖 Windows 裸 JSON/UTF-8 上限、JWT 精简指纹、跨环境与外部修改、结果不确定、重启恢复、保留外部登录、取消/旧 flow、关闭后的排队操作及不接触原生登录的额度/删除。原有 macOS 注入回归继续通过。最后的 helper 加固取得 50 项相关通过，含本机 Node 子进程强制终止与 PID 消失证明；不将它算作 Windows helper 实机证据。此前稳定快照的全量后端 5,231 通过、12 条件跳过，前端 182 文件 / 1,353 通过；类型、构建、copy/locale/UI-hardcode/guardrails 通过。

生产 Dashboard 验收使用真实鉴权 handlers、私有目录、注入 Windows 形式的 keyring 和 loopback Google 响应；它验证实现行为，不验证 Windows API、真实登录或真实额度。最终 27 状态 × 八种简/繁、明/暗、1440/390 组合共 216 张有效截图，312 次本地 API 请求、40 次 Google fixture 请求、零 browser runtime errors。范围覆盖平台门禁、未知身份、过期、切换等待与完成、外部变化、恢复焦点/冲突/确认、登录保存/取消、其他环境、超大凭据、原生读取失败、64 行长列表及长账号移除确认。独立完整复核发现移除确认缺少所选身份，已修正并由同一复核者评为 resolved / ship；该评分只覆盖此修正。文档比对保留原设计系统，既有漂移只记录。截图、原图尺寸/SHA256、当前源码与生产 bundle 指纹保留在本地 `.impeccable/review/20261118/agy-accounts/`。

```bash
node --test test/agy-account-transactions.test.js test/agy-account-api.test.js test/agy-windows-credentials.test.js test/agy-native-process.test.js
npm --prefix dashboard run build
node scripts/acceptance/agy-accounts-ui.mjs /absolute/path/to/local-evidence
```

Windows 的正式 CLI 安装/发现、CredRead/CredWrite/ACL、真实账号切换/撤销、并发原生客户端、重启/崩溃恢复与 helper PID 清理仍需实机和隔离账户验收。真实 Google 账号、macOS 实机、物理设备和屏幕阅读器也没有本次证据。未取得这些证明前，不将 Windows 门禁改为支持，更不发布或宣称 W1 已通过平台验收。
