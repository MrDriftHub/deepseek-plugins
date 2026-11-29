# PostgreSQL 持久化

`dsh-plugin-persistence-postgres` 将会话和应用 KV 数据保存在 PostgreSQL。当前验证基线为 DSH `0.2.2-rc.3`。

## 启动配置

在官方 DSH 的插件管理中安装本插件的 `.tgz`。插件从 DSH Host 的启动环境读取变量。有 `DSH_PERSISTENCE_POSTGRES_URL` 时，插件启用 PostgreSQL 会话和应用数据存储。缺省时使用官方本地后端。设置或更换变量后须重启 DSH。

| 变量 | 值 |
| --- | --- |
| `DSH_PERSISTENCE_POSTGRES_URL` | 启用所需的 `postgresql://` 连接串 |
| `DSH_PERSISTENCE_POSTGRES_SCHEMA` | 缺省为 `dsh_persistence` |
| `DSH_PERSISTENCE_POSTGRES_NAMESPACE` | 缺省为当前 DSH profile 名称，如 `desktop` |
| `DSH_PERSISTENCE_POSTGRES_MAX_CONNECTIONS` | 缺省为 `10` |
| `DSH_PERSISTENCE_POSTGRES_MAX_SESSION_CONNECTIONS` | 缺省为 `32` |
| `DSH_PERSISTENCE_POSTGRES_CONNECTION_TIMEOUT_MS` | 缺省为 `10000` |
| `DSH_PERSISTENCE_POSTGRES_STATEMENT_TIMEOUT_MS` | 缺省为 `30000` |
| `DSH_PERSISTENCE_POSTGRES_IDLE_TIMEOUT_MS` | 缺省为 `30000` |

Windows 桌面端可以把 [desktop-env.example.ps1](desktop-env.example.ps1) 复制到本机配置目录，填入连接串，在同一个 PowerShell 窗口执行配置文件并启动桌面端。先正常退出已打开的 DSH。官方 DSH 的项目和 DSH Home `.env` 会拒绝 `DSH_` 变量。部署为服务时，把相同变量交给启动 DSH Host 的服务进程。[官方启动环境规则](https://github.com/deepseek-ai/deepseek-harness/blob/38a6a5c965aa99ab525161efb7cc5cf1fe62fced/packages/boot/app-boot/src/index.ts#L158)

```powershell
. 'C:\DSH-Config\persistence-postgres.ps1'
Start-Process -FilePath "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe"
```

同一个数据库和 Schema 可以承载多个 namespace。每个并发运行的 profile 应配置各自的 namespace。同一 namespace 只允许一个写入实例。需要在数据库权限层限制应用身份时，应为实例配置各自的数据库角色和 Schema 授权。

## 公开接口

根导出提供 `PostgresDatabase`。`/storage` 将 PostgreSQL 接入官方应用 KV 存储，`/session` 接入官方会话存储。

## 开发验证

`plugins/dev.ps1 -Action build -Plugin persistence-postgres` 构建插件。运行包内 PostgreSQL 集成测试时，`DSH_TEST_POSTGRES_URL` 指向允许测试创建独立 Schema 的 PostgreSQL 实例。
