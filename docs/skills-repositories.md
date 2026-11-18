# Skill 仓库来源

Skills → 发现 → 管理来源支持公开 HTTPS 的 GitHub、GitLab、Gitea、Forgejo/Codeberg 仓库。裸 `owner/repository` 仍表示 GitHub。`github.com`、`gitlab.com`、`codeberg.org` 可以直接识别；其他站点必须明确选择托管类型，主机身份保留非默认端口。

可填写分支、标签或完整 commit，以及限定发现范围的子目录。GitLab 支持多级 namespace；tree/blob/src URL 支持目录和含 `/` 的 ref。未明确 ref 的路径 URL 从最长可解析 ref 开始查找；有歧义时填写完整 ref。根目录 `SKILL.md` 与子目录 Skill 都能安装。

一次发现或更新先解析不可变 commit。目录树、元数据、文件与来源链接使用同一个 commit；安装详情显示这个 commit。检查更新会重新解析原 ref，比较源文件签名。添加仓库只保存来源，安装仍是显式操作；不会执行仓库的安装脚本。

来源存为 `repositorySource`：`forge/host/namespace/repository/ref/directory/commit`，兼容旧 `repoOwner/repoName/repoBranch`。旧 GitHub ID、目录、备注与分发意图不重命名。其他托管站点的 ID 包含完整来源身份，安装目录使用 Skill 名加稳定来源后缀，允许同名跨站安装。缓存、来源筛选、发现、更新分组和移除都区分主机；同一站点的不同 ref/发现目录可分别保存与移除。

公共请求不附带 GitHub 或其他站点的登录 token，并拒绝 HTTP、内嵌凭据、query/fragment 和重定向。每次请求最长20秒，一次操作最多180秒；JSON8 MiB、单文件10 MiB、总响应64 MiB、目录树20,000条、GitLab200页、Skill2,000文件。截断树、越界路径、符号链接和超限安装拒绝。发现失败保留来源与重试原因，部分失败不会缓存成全成功。

安装先下载到独立暂存目录，提交前重读 registry。下载期间卸载、来源变更、同目录替换与用户修改阻止覆盖；更新保留最新分发设置和备注，失败保留旧副本。受管 Skill 的停用/恢复、共享交接和 runtime 目录保护继续沿原合同。外部 `.agents/.skill-lock.json` receipt 只验证它实际证明的 GitHub 来源，不能为其他 forge 背书。Provider Switch 的本地 Skill 库和备份导入仍按原目录、scope、receipt 合同运作；角色导入仍只接受其原有 GitHub/本地来源。

本地验收与平台范围见 [11-18 实施记录](upstream-integration-2026-11-18.md)。UI 复现：

```sh
npm run dashboard:build
node scripts/acceptance/skill-forges-ui.mjs
```

脚本使用真实本地 API、独立 HOME、原生 Skill 目录和构建后的界面；公开仓库 HTTP 响应为确定性 fixtures。它不会修改用户已安装 Skill 或发布云数据。
