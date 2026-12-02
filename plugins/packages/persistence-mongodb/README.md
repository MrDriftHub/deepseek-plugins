# MongoDB 持久化

`dsh-plugin-persistence-mongodb` 使用 MongoDB 保存应用数据和会话事件，支持官方 DSH `0.2.2-rc.1` 和 `0.2.2-rc.3`。MongoDB 须为 5.0 或更新版本，并启用支持事务的副本集，或通过 `mongos` 连接集群。

## 配置与启用

在 DSH 插件管理中导入本插件的 `.tgz`，向 DSH Host 的启动进程提供环境变量，然后重启。未指定后端时，只有 `DSH_PERSISTENCE_MONGODB_URL` 有值就自动选用 MongoDB。若 MongoDB 与 PostgreSQL 的持久化连接地址均有值，需要显式设置 `DSH_PERSISTENCE_BACKEND`。文件和附件供应商由自己的启动变量选择。

| 变量 | 值 |
| --- | --- |
| `DSH_PERSISTENCE_BACKEND` | 可选 `local`、`postgres`、`mongodb`。无连接地址时默认 `local`。 |
| `DSH_PERSISTENCE_MONGODB_URL` | 启用 MongoDB 所需的 `mongodb://` 或 `mongodb+srv://` 连接串。 |
| `DSH_PERSISTENCE_MONGODB_DATABASE` | 默认 `dsh_persistence`。 |
| `DSH_PERSISTENCE_MONGODB_NAMESPACE` | 默认为当前 DSH profile 名称，如 `desktop`。 |
| `DSH_PERSISTENCE_MONGODB_TLS_CA_FILE` | 可选。服务器使用私有 CA 时，填写 DSH Host 可以读取的 CA 证书路径。 |
| `DSH_PERSISTENCE_MONGODB_MAX_CONNECTIONS` | 默认 `10`。 |
| `DSH_PERSISTENCE_MONGODB_CONNECTION_TIMEOUT_MS` | 默认 `10000`。 |
| `DSH_PERSISTENCE_MONGODB_OPERATION_TIMEOUT_MS` | 默认 `30000`。 |
| `DSH_PERSISTENCE_MONGODB_LEASE_DURATION_MS` | 默认 `120000`。 |

在 Windows 桌面端，先退出已打开的 DSH，复制 [PowerShell 配置示例](desktop-env.example.ps1) 并填入连接串。在同一个 PowerShell 窗口加载配置，然后启动 DSH。官方 DSH 将 `DSH_` 变量从启动进程继承，工作目录或 DSH Home 的 `.env` 会拒绝这些变量。[官方启动环境规则](https://github.com/deepseek-ai/deepseek-harness/blob/38a6a5c965aa99ab525161efb7cc5cf1fe62fced/packages/boot/app-boot/src/index.ts#L158)

```powershell
. 'C:\DSH-Config\persistence-mongodb.ps1'
Start-Process -FilePath "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe"
```

并发启动多个实例时，为每个实例选择独立 namespace。同一个 namespace 同时只能有一个写入实例。数据库账号授权可以进一步将不同租户隔离到各自的数据库。使用本地持久化时，设置 `DSH_PERSISTENCE_BACKEND=local` 后重启。

## 公开接口

- 根导出提供 `MongoDatabase` 和 Cordis 数据库插件；`/storage` 提供官方 KV 后端，`/session` 提供官方会话持久化。
- `MongoDatabase` 在启用时验证服务器与存储格式、初始化保留集合和索引，并取得当前 namespace 的独占租约。应用数据和会话写入使用带所有权栅栏的事务。

## 开发验证

`plugins/dev.ps1 -Action build -Plugin persistence-mongodb` 构建插件。运行包内数据库测试需要本地测试 PostgreSQL/MongoDB 服务和独立测试范围。

