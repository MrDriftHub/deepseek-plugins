# 基础插件构建包

这里存放通过验收的持久化、文件存储、认证、执行环境和平台管理界面插件。每个插件独立打包，提供版本化接口并明确声明依赖。调用方通过公开接口使用能力。持久化和文件存储的供应商可分别选择，业务插件按实际功能依赖基础服务。

按归档内 `package.json` 的 `name` 识别同一插件。整个 `plugins/tgz` 内每个插件保留一份当前构建包。

通过原版 DSH 的 Profile 插件管理安装归档，由包内的 Cordis Bundle 和 `cordis.patch.yml` 装配公开服务与浏览器模块。企业基础包和选定的持久化、文件存储提供方安装在同一个中央 Web Profile，官方源码和发行文件保持原样。

## 持久化与文件存储

在官方 DSH 安装需要的归档。可以安装多个候选供应商，分别设置 `DSH_PERSISTENCE_BACKEND` 和 `DSH_FILES_BACKEND` 选择本次启动的后端。两种类型都接受 `local`。同类只配置一个供应商时可省略该类型的选择变量。选择新后端只改变本次启动的数据位置，已有数据的迁移按供应商文档单独执行。

| 基础能力 | 归档 | 配置 |
| --- | --- | --- |
| 应用和会话持久化 | [PostgreSQL](dsh-plugin-persistence-postgres-0.2.2-rc.3-0.0.29.tgz) · [MongoDB](dsh-plugin-persistence-mongodb-0.2.2-rc.3-0.0.23.tgz) | [PostgreSQL 变量](../../packages/persistence-postgres/README.md) · [MongoDB 变量](../../packages/persistence-mongodb/README.md) |
| 文件与附件 | [PostgreSQL](dsh-plugin-fs-postgres-0.2.2-rc.3-0.0.31.tgz) · [MongoDB](dsh-plugin-fs-mongodb-0.2.2-rc.3-0.0.24.tgz) · [S3／MinIO](dsh-plugin-fs-s3-0.2.2-rc.3-0.0.25.tgz) | [PostgreSQL 变量](../../packages/fs-postgres/README.md) · [MongoDB 变量](../../packages/fs-mongodb/README.md) · [S3 变量](../../packages/fs-s3/README.md) |

## 认证、执行与平台界面

| 基础能力 | 归档 | 配置 |
| --- | --- | --- |
| 注册、登录、会话与用户管理 | [认证](dsh-plugin-user-auth-0.2.2-rc.3-0.0.73.tgz) | [认证配置](../../packages/user-auth/README.md) |
| 每账号执行环境与 SSH 接入 | [用户环境](dsh-plugin-user-environment-0.2.2-rc.3-0.0.49.tgz) | [用户环境说明](../../packages/user-environment/README.md) |
| 模型管理界面（基础组件） | [UI Model](dsh-plugin-ui-model-0.2.2-rc.3-0.0.41.tgz) | [UI Model 说明](../../packages/ui-model/README.md) |
| 管理员的全局插件管理界面 | [插件管理](dsh-plugin-ui-plugin-manager-0.2.2-rc.3-0.0.23.tgz) | [插件管理说明](../../packages/ui-plugin-manager/README.md) |
| 侧栏与新会话首页品牌 | [方序品牌主题](dsh-plugin-ui-brand-0.2.2-rc.3-0.0.1.tgz) | [品牌资源及版本适配](../../packages/ui-brand/README.md) |
| Harness Web 补丁及 HTML 图片预览 | [Harness 补丁](dsh-plugin-harness-patches-0.2.2-rc.3-0.0.3.tgz) | [插件说明](https://github.com/MrDriftHub/deepseek-harness/tree/main/plugins/packages/harness-patches) |

方序品牌主题 `0.2.2-rc.3-0.0.1` 已在干净的官方 `0.2.2-rc.3` Web Profile 安装。WebKit 实测覆盖侧栏收放、选择工作区、首页问候、明暗主题及 390px 窄屏。在官方插件管理页停用后，首页原标语和徽标恢复。归档 SHA-256 为 `7012e620df22558e8143e48e729fea39b13999770da8d1edc0b8702623305db3`。

企业 Web 的账号、用户管理页和设置内的账号操作由 `user-auth` 提供。插件管理由 `ui-plugin-manager` 独立提供，中央统一管理插件清单、安装、配置和启停。模型配置、凭据及推理由中央模型服务负责。

`user-environment` 在中央保存账号的工作区与会话归属，为已授权会话绑定该账号的 SSH 执行作用域。中央 Agent 使用此作用域读写执行机上的项目文件、运行命令并打开终端。Linux home 和默认工作区按账号保持独立；聊天附件与会话持久化使用中央选定的提供方。身份、目录和 SSH 配置见用户环境说明。

在启动中央 DSH 进程的环境中提供各插件要求的变量，具体配置以对应包的说明为准。官方 DSH 自带的 `.env` 会拒绝 `DSH_` 变量。
