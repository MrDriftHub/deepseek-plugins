# Skills

Skills is an optional central plugin for the official DSH 0.2.3-alpha.3 Profile. Build it from the project root with `pnpm --dir plugins --filter dsh-plugin-app-skills run pack`, then install its archive through DSH's native plugin manager or add the package to the Profile and mount the published Cordis entry:

```yaml
- insert:
    - id: skill-marketplace
      name: dsh-plugin-app-skills
```

The default bundle mounts the same central entry. The plugin declares [`persistence.skills`](src/contracts/persistence.ts) and supplies its business rules to `open`. The Profile selects an implementation. Skill installation uses the authenticated workspace SSH scope and the system Python interpreter (3.11 or newer). No Node.js installation is required on the workspace host.

## 开发入口

| 功能 | 源码 |
| --- | --- |
| 装配与契约 | [入口](src/index.ts)、[市场与持久化](src/contracts/) |
| 页面与状态 | [技能页](src/client/pages/SkillsPage.tsx)、[技能市场](src/client/pages/marketplace/MarketplacePage.tsx)、[个人技能](src/client/pages/personal/PersonalSkillsPage.tsx) |
| 交互与展示 | [请求](src/client/api/)、[组件](src/client/components/)、[弹窗](src/client/dialogs/)、[文案](src/client/i18n/)、[样式](src/client/styles/) |
| 请求处理 | [授权](src/server/access/)、[路由](src/server/http/)、[业务服务](src/server/services/) |
| 数据及文件 | [注册表](src/server/registry/)、[存储适配](src/server/storage/)、[工作区](src/server/workspace/)、[技能包](src/server/packages/) |

## Ownership and permissions

The central Profile owns the browser assets, shared catalogue, ZIP archives, icons, publication data, installation receipts and usage counters. The sidebar uses `skills.browse`. The store (`skills.browse.store`) supports preview, publication and installation. Personal management (`skills.browse.personal`) supports preview, enablement and removal of the signed-in account's copies. At least one tab is required. The store lists skills by name and shows download counts. Personal management retains sorting and status filters. The server records the authenticated account as the publisher. Installing a skill additionally requires a ready personal workspace, after which the account can use it in any of its own workspaces. Publication and browsing remain available when the execution service is unavailable.

The central HTTP handler verifies the login with `userAuth.resolveManagementRequest` and checks the session on protected actions. The browser sends the release ID with the fixed personal scope. The server derives the execution account from the authenticated session.

The publisher and administrators with skill publication access can remove a release from the public catalogue. Its archives and installation receipts remain available for existing personal copies. A removed archive stays unlisted when the same release is uploaded again.

## Personal execution

Install, enable, disable and uninstall transactions open a short-lived account scope through `platform.workspaceExecution.openScope`. The subprocess provider writes the validated bundle to the account's `$HOME/.dsh/skills`. It stages files outside the discovery directory and moves the complete bundle into place. The central service records a receipt after a successful file write. A retry verifies an existing identical bundle and reuses the receipt.

The personal management pane lists completed installations for the authenticated account. There is currently no published account-scoped source for independently imported or project skills. Preview and skill loading use `platform.accountFiles.withFiles` to read the private copy. Both verify the receipt owner and canonical path. Project skills also require the current workspace to match the receipt through `platform.workspaceOwnership`. Disabling moves its entire directory out of discovery and filters the receipt from the central Skill Registry. Enabling restores that copy. Uninstall removes that copy and retains the public package and its download count. Uninstall verifies the original `SKILL.md`, owned directories, and packaged paths. Edited or missing packaged resources can be removed with the copy. Lifecycle commands can resume after an interrupted filesystem change.

File count and size describe the validated files written for the current installation. The date is the installation completion date. The store cards display public download totals. Each successful native skill load or committed explicit invocation increments the account installation's usage count. PostgreSQL applies concurrent increments atomically. Installation retries reuse the same receipt and count its first successful completion once. Replaying an already committed usage notification after a restart can increment the usage count again.

## Storage

The PostgreSQL provider manages the schema, write transactions and namespace. `skill_packages` stores one row per release, with the original ZIP and optional icon as binary data, their SHA-256 digests, publication state and install count. `skill_installations` associates the account and release with the installation receipt, relative filesystem path, enabled state and usage count. The file contents of an installed copy live on the account execution machine.

## 安全审计

技能商店和个人技能通过可选的 `monitoring.events` 服务记录列表、预览、发布、安装、启停、卸载和下架请求。服务端根据已授权的账号和已校验的技能或安装 ID 标识对象。预览保留返回的 Markdown，发布仅报送文件名、大小、摘要及技能信息，ZIP、图标二进制和 SSH 路径不进入审计。安装、启停和卸载使用实际安装凭据记录变更前后状态。失败时记录错误码。就绪检测和图标加载不重复记录。

匹配已安装技能、账号、目录及内容后，`skills.use` 记录经验证的工具调用或显式使用，包含会话 ID 和调用 ID 或消息 ID。经平台确认的运行中子会话只用于审计归属，不授予额外权限或增加使用次数。工具的原始执行结果和失败由监控中心统一观察。缺少审计服务时保持现有授权、安装和使用统计行为。
