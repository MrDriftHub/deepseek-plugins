# PostgreSQL 持久化

`dsh-plugin-persistence-postgres` 将会话和应用 KV 数据保存在 PostgreSQL。当前验证基线为 DSH `0.2.3-alpha.3`。

## 启动配置

在官方 DSH 的插件管理中安装本插件的 `.tgz`。插件从 DSH Host 的启动环境读取变量。有 `DSH_PERSISTENCE_POSTGRES_URL` 时，插件启用 PostgreSQL 会话和应用数据存储。缺省时使用官方本地后端。设置或更换变量后须重启 DSH。

| 变量 | 值 |
| --- | --- |
| `DSH_PERSISTENCE_POSTGRES_URL` | 启用所需的 `postgresql://` 连接串 |
| `DSH_PERSISTENCE_POSTGRES_SCHEMA` | 缺省为 `dsh_persistence` |
| `DSH_PERSISTENCE_POSTGRES_NAMESPACE` | 缺省为当前 DSH profile 名称，如 `web` |
| `DSH_PERSISTENCE_POSTGRES_MAX_CONNECTIONS` | 缺省为 `10` |
| `DSH_PERSISTENCE_POSTGRES_MAX_SESSION_CONNECTIONS` | 缺省为 `32` |
| `DSH_PERSISTENCE_POSTGRES_CONNECTION_TIMEOUT_MS` | 缺省为 `10000` |
| `DSH_PERSISTENCE_POSTGRES_STATEMENT_TIMEOUT_MS` | 缺省为 `30000` |
| `DSH_PERSISTENCE_POSTGRES_IDLE_TIMEOUT_MS` | 缺省为 `30000` |

将本表中的变量写入宿主机 `$DSH_DEPLOY_DIR/.env`。首次选择该供应商时装配对应的 Bundle。变更部署变量后使用相同的数据、插件及 SSH 挂载重新创建中央 Web 容器，让 Docker 注入新值。[部署配置](../../../README.md)

同一个数据库和 Schema 可以承载多个 namespace。每个并发运行的 profile 应配置各自的 namespace。同一 namespace 只允许一个写入实例。需要在数据库权限层限制应用身份时，应为实例配置各自的数据库角色和 Schema 授权。

## 公开接口

根导出提供 `PostgresDatabase`。`/storage` 将 PostgreSQL 接入官方应用 KV 存储，`/session` 接入官方会话存储。

## 会话永久删除的存储边界

`/session` 在已挂载的会话持久化服务上提供 Host 接口 `centralSessionPurge`。接口第一版接受会话 ID 和可选的取消信号。调用方须先校验登录和会话归属、持久阻止目标重新打开并收尾会话运行。此接口只接收已经完成上述步骤的宿主调用。

PostgreSQL 提供方管理本 namespace 的会话日志与删除标记，并使用会话写租约在一个事务中写入标记、删除会话头与事件。打开的句柄或仍存在的派生会话会使该次删除失败。派生记录的首次落盘与父会话删除互斥。成功后相同 ID 无法重新创建，重复删除可以安全确认结果。

工作区归档与排序、账号归属、投影缓存和附件由各自的服务协调。此接口的删除范围仅覆盖本提供方的会话头和会话事件。

## 开发验证

`plugins/dev.ps1 -Action build -Plugin persistence-postgres` 构建插件。运行包内 PostgreSQL 集成测试时，`DSH_TEST_POSTGRES_URL` 指向允许测试创建独立 Schema 的 PostgreSQL 实例。
