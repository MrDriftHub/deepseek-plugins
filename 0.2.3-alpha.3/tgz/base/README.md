# 基础插件归档

## PostgreSQL Web 预装清单

中央 Web 的 PostgreSQL 部署使用下列七个 Bundle。表中的归档都要登记到 Web Profile 的 `dependencies` 和 `dsh.profile.bundles`。[部署命令和配置示例](../../README.md)

| 能力与配置 | 交付归档 |
|---|---|
| [PostgreSQL 文件与附件](../../plugins/packages/fs-postgres/README.md) | [dsh-plugin-fs-postgres-0.2.3-alpha.3-0.0.31.tgz](dsh-plugin-fs-postgres-0.2.3-alpha.3-0.0.31.tgz) |
| [PostgreSQL 应用和会话持久化](../../plugins/packages/persistence-postgres/README.md) | [dsh-plugin-persistence-postgres-0.2.3-alpha.3-0.0.29.tgz](dsh-plugin-persistence-postgres-0.2.3-alpha.3-0.0.29.tgz) |
| [共享模型设置](../../plugins/packages/ui-model/README.md) | [dsh-plugin-ui-model-0.2.3-alpha.3-0.0.42.tgz](dsh-plugin-ui-model-0.2.3-alpha.3-0.0.42.tgz) |
| [登录、账号与授权](../../plugins/packages/user-auth/README.md) | [dsh-plugin-user-auth-0.2.3-alpha.3-0.0.73.tgz](dsh-plugin-user-auth-0.2.3-alpha.3-0.0.73.tgz) |
| [个人工作区、SSH 与会话归属](../../plugins/packages/user-environment/README.md) | [dsh-plugin-user-environment-0.2.3-alpha.3-0.0.49.tgz](dsh-plugin-user-environment-0.2.3-alpha.3-0.0.49.tgz) |
| [中央插件管理](../../plugins/packages/ui-plugin-manager/README.md) | [dsh-plugin-ui-plugin-manager-0.2.3-alpha.3-0.0.23.tgz](dsh-plugin-ui-plugin-manager-0.2.3-alpha.3-0.0.23.tgz) |
| [Harness 补丁及 HTML 图片预览](../../plugins/packages/harness-patches/README.md) | [dsh-plugin-harness-patches-0.2.3-alpha.3-0.0.3.tgz](dsh-plugin-harness-patches-0.2.3-alpha.3-0.0.3.tgz) |

## 其他基础包

按部署配置选择持久化和文件供应商。两者分别由 `DSH_PERSISTENCE_BACKEND` 和 `DSH_FILES_BACKEND` 选择。品牌包可按需启用。

| 能力与配置 | 交付归档 |
|---|---|
| [MongoDB 持久化供应商](../../plugins/packages/persistence-mongodb/README.md) | [dsh-plugin-persistence-mongodb-0.2.3-alpha.3-0.0.23.tgz](dsh-plugin-persistence-mongodb-0.2.3-alpha.3-0.0.23.tgz) |
| [MongoDB 文件与附件供应商](../../plugins/packages/fs-mongodb/README.md) | [dsh-plugin-fs-mongodb-0.2.3-alpha.3-0.0.24.tgz](dsh-plugin-fs-mongodb-0.2.3-alpha.3-0.0.24.tgz) |
| [S3 兼容文件与附件供应商](../../plugins/packages/fs-s3/README.md) | [dsh-plugin-fs-s3-0.2.3-alpha.3-0.0.25.tgz](dsh-plugin-fs-s3-0.2.3-alpha.3-0.0.25.tgz) |
| [侧栏与新会话品牌](../../plugins/packages/ui-brand/README.md) | [dsh-plugin-ui-brand-0.2.3-alpha.3-0.0.1.tgz](dsh-plugin-ui-brand-0.2.3-alpha.3-0.0.1.tgz) |

## 归档放置与加载

| 位置 | 用途 |
|---|---|
| `$DSH_PLUGIN_SOURCE_DIR` | 宿主机交付来源。使用本目录的归档时，从本版本目录设为 `$PWD/tgz/base`。 |
| `$DSH_DEPLOY_DIR/plugins/` | 宿主机部署副本。只复制本次 Profile 选用的归档。 |
| `/var/lib/dsh/profiles/web/bundles/` | 容器中只读的归档挂载位置。Profile 依赖用 `file:./bundles/文件名.tgz` 引用。 |

宿主机的 `$DSH_DEPLOY_DIR/data/profiles/web/package.json` 保存 Web Profile。容器从 `/var/lib/dsh/profiles/web` 装配 Bundle 与依赖。中央服务通过 Docker 的 `--env-file "$DSH_DEPLOY_DIR/.env"` 读取部署变量。
