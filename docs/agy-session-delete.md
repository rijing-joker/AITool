# AGY CLI 会话删除与恢复

CLI 会话页可以预览并删除已关闭的 Linux 原生 `antigravity-cli` 会话，包括 AiTool 管理的原生启动目录。只开放已确认 UUID、完整 transcript 路径和 summary schema 的 `native-cli` / `managed-cli` 根。IDE、Insiders、T3 ACP、只有索引的条目、未知格式及未验证的平台继续要求在原生客户端处理。这里的历史删除与保存账号删除是两种独立操作。

预览和确认都取得原生 presence 文件的 OS advisory 锁。Linux 使用系统 `flock` 获取继承的文件描述符，Node 保留同一 open-file-description 至操作结束；普通 Node 锁文件不替代这个锁。官方 ACP 不持有旧 presence lease，因此还检查同用户原生进程的明确运行目录和所选 transcript / DB 的打开句柄。运行中的原生客户端会拒绝删除，请先关闭它。

确认版本包含所选 brain 完整目录、独立 conversation DB 及 WAL/SHM/journal、annotations、共享 summary DB 及伴随文件、旧二进制索引、presence 和根类型。最多 4,096 个条目、单文件 64 MiB、总计 128 MiB；范围、物理路径、inode 或内容变化都需要重新预览。SQLite schema 预检使用私有 DB/WAL 副本，避免向原始 SHM 写读标记；真正写入持有 `BEGIN IMMEDIATE` 和 `synchronous=FULL`。未确认的 triggers、关联外键或主键结构会拒绝操作。

删除以 legacy protobuf map 的 **key** 和 SQLite 的 **conversation_id** 为身份。Summary 的 trajectory ID、metadata root conversation 和 fork-parent 值是引用，可以与所选 ID 不同。其他 summary 行及其父引用保留原字节。官方较新 CLI 只有 SQLite `raw_summary`、没有 legacy protobuf 文件时，验证 BLOB 格式并保持旧文件不存在。

同文件系统的私有恢复目录是 `<nativeRoot>/.aitool-delete-recovery/<UUID>/`。在原生改动前，先写入并 flush 文件备份、目录、原索引和恢复 manifest，再把所选原生文件原子移入 journal、替换所选索引项、删除所选 SQL 主键。任一阶段失败会恢复；外部改动阻止恢复时保留 journal。完成后的清理独立于事务，清理失败不会将已提交删除误当成回滚。Linux presence 文件保持原 inode，避免仍持有旧锁的句柄与新建锁并存。

会话页会显示待恢复记录，即使历史列表为空。用户明确选择“恢复会话”；冲突、占用、过期版本和格式错误提供本地化提示。失败保留记录，可重新载入版本后重试；外部替换不会被覆盖。恢复重新检查原配置范围、目录和共享 DB 的物理身份，以及各备份的类型、大小和摘要。损坏、过大的或重定向的 journal 会拒绝读取。恢复只补回所选原生记录，保留其他 SQL 行和外部变更。

批量删除逐项报告。预览包含共享 summary/index；同一原生根内先删除一项后，后续项的旧预览会失效，需要重新预览再确认。不会在用户确认之后自动换用一个未确认的新版本。

`GET /api/cli-sessions/recovery` 和 `POST /api/cli-sessions/recover` 均要求本地鉴权并禁止缓存。列表仅包含恢复 ID、所选会话身份和 manifest 的强版本，不返回正文、SQL 行或凭据。恢复备份会包含原生会话内容，保留在原生根内的 0700 私有目录；它不进入 analytics、上传队列或可携配置备份。删除历史不撤回既有用量统计。

## 验证与复跑

Node 24 的专项测试覆盖 Linux 原生锁、两会话隔离、父引用、SQLite-only、活跃/空 WAL、多事务阶段失败、外部替换、重启恢复、共享 DB 重定向、损坏文件及完成后清理失败。API 测试覆盖恢复鉴权和无缓存；会话页测试覆盖空列表恢复、重复点击、错误本地化、保留与重新载入版本、离开页面取消读取。

官方 Linux CLI 1.5.14 已通过隔离验收：显式原生目录、synthetic Gemini API key 和 loopback Gemini 响应生成真实原生 DB/transcript。活跃 ACP 拒绝删除，关闭后删除成功，再启动官方 ACP `session/list` 不复活所选 ID，其他原生行保持不变。官方报告 usage 为 20 input / 5 output / 25 total。没有真实账号、计费请求或交互 CLI 首次条款接受；此证据限于官方 ACP 的原生存储和重开行为。

```bash
node scripts/acceptance/agy-session-delete-native.cjs /absolute/path/to/antigravity /absolute/path/to/report.json
npm --prefix dashboard run build
node scripts/acceptance/agy-session-delete-ui.mjs /absolute/path/to/local-evidence
```

界面脚本使用生产 Dashboard、真实鉴权 handlers 和私有原生 fixtures，覆盖简/繁、明/暗、1440/390 的预览、占用、格式、版本变化、成功、提交后中断的空列表恢复、外部冲突、重新载入与单次重试。它关闭外部浏览器请求，不使用真实账号。

macOS / Windows 删除锁和原生存储的实际验收尚未取得，能力仍关闭。物理手机、桌面图形启动和屏幕阅读器也保持待验收；浏览器及原生协议 fixtures 不替代这些证据。所有变更按普通 `dev` 提交，无版本、发布或部署变化。
