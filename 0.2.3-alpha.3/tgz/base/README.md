# 基础插件归档

## PostgreSQL Web 核心插件

下表列出 PostgreSQL Web 的七个核心插件。标准部署安装本目录的 11 个归档和上一级的 6 个归档。完整的安装清单、启用顺序和部署步骤见 [Web Profile](../../docker/profile/package.json) 和 [部署说明](../../README.md#部署)。

| 能力与配置 | 交付归档 |
|---|---|
| [PostgreSQL 文件与附件](../../plugins/packages/fs-postgres/README.md) | [dsh-plugin-fs-postgres-0.2.3-alpha.3-0.0.32.tgz](dsh-plugin-fs-postgres-0.2.3-alpha.3-0.0.32.tgz) |
| [PostgreSQL 应用和会话持久化](../../plugins/packages/persistence-postgres/README.md) | [dsh-plugin-persistence-postgres-0.2.3-alpha.3-0.0.30.tgz](dsh-plugin-persistence-postgres-0.2.3-alpha.3-0.0.30.tgz) |
| [共享模型设置](../../plugins/packages/ui-model/README.md) | [dsh-plugin-ui-model-0.2.3-alpha.3-0.0.51.tgz](dsh-plugin-ui-model-0.2.3-alpha.3-0.0.51.tgz) |
| [登录、账号与授权](../../plugins/packages/user-auth/README.md) | [dsh-plugin-user-auth-0.2.3-alpha.3-0.0.85.tgz](dsh-plugin-user-auth-0.2.3-alpha.3-0.0.85.tgz) |
| [个人工作区、SSH 与会话归属](../../plugins/packages/user-environment/README.md) | [dsh-plugin-user-environment-0.2.3-alpha.3-0.0.57.tgz](dsh-plugin-user-environment-0.2.3-alpha.3-0.0.57.tgz) |
| [中央插件管理](../../plugins/packages/ui-plugin-manager/README.md) | [dsh-plugin-ui-plugin-manager-0.2.3-alpha.3-0.0.26.tgz](dsh-plugin-ui-plugin-manager-0.2.3-alpha.3-0.0.26.tgz) |
| [Harness 补丁](../../plugins/packages/harness-patches/README.md) | [dsh-plugin-harness-patches-0.2.3-alpha.3-0.0.12.tgz](dsh-plugin-harness-patches-0.2.3-alpha.3-0.0.12.tgz) |

## 其他基础包

按部署配置选择持久化和文件供应商。两者分别由 `DSH_PERSISTENCE_BACKEND` 和 `DSH_FILES_BACKEND` 选择。YuJun 主题随包安装，按需启用。在 Web Profile 的 `dsh.profile.bundles` 中加入 `dsh-plugin-ui-brand`，重载服务后刷新页面即可使用。账号插件从 0.0.78 起提供五个独立的登录外观槽位。未启用账号插件时，主题仍可用于工作台。

| 能力与配置 | 交付归档 |
|---|---|
| [MongoDB 持久化供应商](../../plugins/packages/persistence-mongodb/README.md) | [dsh-plugin-persistence-mongodb-0.2.3-alpha.3-0.0.24.tgz](dsh-plugin-persistence-mongodb-0.2.3-alpha.3-0.0.24.tgz) |
| [MongoDB 文件与附件供应商](../../plugins/packages/fs-mongodb/README.md) | [dsh-plugin-fs-mongodb-0.2.3-alpha.3-0.0.25.tgz](dsh-plugin-fs-mongodb-0.2.3-alpha.3-0.0.25.tgz) |
| [S3 兼容文件与附件供应商](../../plugins/packages/fs-s3/README.md) | [dsh-plugin-fs-s3-0.2.3-alpha.3-0.0.26.tgz](dsh-plugin-fs-s3-0.2.3-alpha.3-0.0.26.tgz) |
| [YuJun · 朱印山水主题](../../plugins/packages/ui-brand/README.md) | [dsh-plugin-ui-brand-0.2.3-alpha.3-0.0.7.tgz](dsh-plugin-ui-brand-0.2.3-alpha.3-0.0.7.tgz) |

## 归档放置与加载

| 位置 | 用途 |
|---|---|
| `$DSH_PLUGIN_SOURCE_DIR` | 手动调试本目录的基础包时，来源可设为本版本目录下的 `$PWD/tgz/base`。 |
| `$DSH_DEPLOY_DIR/plugins/` | 宿主机部署副本。标准部署在这里放置 Web Profile 引用的 17 个归档。 |
| `/var/lib/dsh/profiles/web/bundles/` | 容器中只读的归档挂载位置。Profile 依赖用 `file:./bundles/文件名.tgz` 引用。 |

宿主机的 `$DSH_DEPLOY_DIR/data/profiles/web/package.json` 保存 Web Profile。容器从 `/var/lib/dsh/profiles/web` 装配 Bundle 与依赖。中央服务通过 Docker 的 `--env-file "$DSH_DEPLOY_DIR/.env"` 读取部署变量。
