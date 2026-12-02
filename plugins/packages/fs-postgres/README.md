# PostgreSQL 文件存储

`dsh-plugin-fs-postgres` 将工作区文件和附件保存在 PostgreSQL。当前验证基线为 DSH `0.2.2-rc.3`。文件内容和存储格式分别记录在 `fs_postgres_objects` 和 `fs_postgres_meta`。文件存储与会话持久化可以连接同一个 PostgreSQL 实例，分别配置凭据和 Schema。

## 启动配置

在官方 DSH 的插件管理中安装本插件的 `.tgz`。插件从 DSH Host 的启动环境读取变量。有 `DSH_FILES_POSTGRES_URL` 时，插件启用 PostgreSQL 工作区文件和附件存储。缺省时使用官方本地后端。设置或更换变量后须重启 DSH。

| 变量 | 值 |
| --- | --- |
| `DSH_FILES_POSTGRES_URL` | 启用所需的 `postgresql://` 连接串 |
| `DSH_FILES_POSTGRES_SCHEMA` | 缺省为 `dsh_files` |
| `DSH_FILES_POSTGRES_NAMESPACE` | 缺省为当前 DSH profile 名称，如 `desktop` |
| `DSH_FILES_POSTGRES_WORKSPACE_ROOT` | 专用本机绝对目录，缺省为 DSH Home 下的 `workspaces/postgres/<namespace>` |
| `DSH_FILES_POSTGRES_WORKSPACE_ID` | 缺省为 `workspace` |
| `DSH_FILES_POSTGRES_MAX_CONNECTIONS` | 缺省为 `5` |
| `DSH_FILES_POSTGRES_CONNECTION_TIMEOUT_MS` | 缺省为 `10000` |
| `DSH_FILES_POSTGRES_STATEMENT_TIMEOUT_MS` | 缺省为 `30000` |
| `DSH_FILES_POSTGRES_IDLE_TIMEOUT_MS` | 缺省为 `10000` |
| `DSH_FILES_POSTGRES_MAX_FILE_BYTES` | 缺省为 `268435456` |
| `DSH_FILES_POSTGRES_SYNC_INTERVAL_MS` | 缺省为 `2000` |
| `DSH_FILES_POSTGRES_MAX_SYNC_FILE_BYTES` | 缺省为 `268435456` |
| `DSH_FILES_POSTGRES_MAX_SYNC_ENTRIES` | 缺省为 `10000` |

Windows 桌面端可以把 [desktop-env.example.ps1](desktop-env.example.ps1) 复制到本机配置目录，填入连接串，在同一个 PowerShell 窗口执行配置文件并启动桌面端。先正常退出已打开的 DSH。官方 DSH 的项目和 DSH Home `.env` 会拒绝 `DSH_` 变量。部署为服务时，把相同变量交给启动 DSH Host 的服务进程。[官方启动环境规则](https://github.com/deepseek-ai/deepseek-harness/blob/38a6a5c965aa99ab525161efb7cc5cf1fe62fced/packages/boot/app-boot/src/index.ts#L158)

```powershell
. 'C:\DSH-Config\fs-postgres.ps1'
Start-Process -FilePath "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe"
```

使用不同 Schema 或命名空间时，配置独立的本机工作目录。命名空间用于应用层隔离，数据库权限由数据库角色和 Schema 授权约束。

## 公开接口

根导出提供 `PostgresFileStore`。`/fs` 提供工作区文件存储，`/attachments` 提供附件存储，`/account-attachments` 按账号和会话隔离附件。

## 工作区、附件与执行

原生企业 Profile 加载 `dsh-plugin-fs-postgres/account-attachments`，并由 `dsh-plugin-user-environment/attachment-scope` 提供 `platform.attachmentScope.v1`。此配置在同一作用域停用原有附件提供方，保留官方文件上传服务。附件图片、块、清单和临时读取缓存按账号及会话隔离，共用中央文件存储连接池。中央配置保存 PostgreSQL 凭据，浏览器和 SSH 执行账号无需数据库凭据。

同一后端可以保存代码、文档、生成文件、聊天图片和上传附件，分别使用内部键前缀。

托管目录是执行时的本地材料化工作目录；持久对象由所选文件供应商保存。Shell、终端与进程由执行供应商负责：Web 使用配置的 SSH 远程环境，桌面执行代理使用本机环境。选择文件后端本身不会创建终端或改变执行位置。

## 验证

`plugins/dev.ps1 -Action build -Plugin fs-postgres` 构建本包。运行包内 PostgreSQL 集成测试时，`DSH_TEST_POSTGRES_URL` 指向允许测试创建独立 Schema 的 PostgreSQL 实例。
