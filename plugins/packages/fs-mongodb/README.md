# MongoDB 文件存储

`dsh-plugin-fs-mongodb` 使用官方 DSH `0.2.2-rc.3`。插件独立提供工作区文件和附件存储。文件内容写入 GridFS，当前版本由元数据文档原子发布。

## 启动配置

在官方 DSH 的插件管理中安装本插件的 `.tgz`，为 DSH Host 配置 `DSH_FILES_MONGODB_URL` 并重启。只配置这一种文件供应商时自动启用 MongoDB。配置了多种文件供应商时，使用 `DSH_FILES_BACKEND=mongodb` 选择 MongoDB，或使用 `DSH_FILES_BACKEND=local` 选择原有本地文件和附件。会话由独立的持久化供应商负责。

| 变量 | 值 |
| --- | --- |
| `DSH_FILES_MONGODB_URL` | 必需，使用 `mongodb://` 或 `mongodb+srv://`。连接账户应能在所选数据库读取、写入和初始化集合与索引 |
| `DSH_FILES_MONGODB_DATABASE` | 默认 `dsh_files` |
| `DSH_FILES_MONGODB_NAMESPACE` | 默认使用当前 DSH profile 名称 |
| `DSH_FILES_MONGODB_COLLECTION_PREFIX` | 默认 `dsh_file_storage` |
| `DSH_FILES_MONGODB_TLS_CA_FILE` | 可选的 CA 证书路径。连接保持 TLS 证书和主机名校验 |
| `DSH_FILES_MONGODB_WORKSPACE_ROOT` | 专用本机绝对目录，默认在 DSH Home 下的 `workspaces/mongodb/<namespace>` |
| `DSH_FILES_MONGODB_WORKSPACE_ID` | 默认 `workspace` |
| `DSH_FILES_MONGODB_MAX_POOL_SIZE` | 默认 `10` |
| `DSH_FILES_MONGODB_CONNECT_TIMEOUT_MS` | 默认 `10000` |
| `DSH_FILES_MONGODB_OPERATION_TIMEOUT_MS` | 默认 `60000` |
| `DSH_FILES_MONGODB_MAX_FILE_BYTES` | 默认 `1073741824` |
| `DSH_FILES_MONGODB_CHUNK_SIZE_BYTES` | 默认 `261120` |
| `DSH_FILES_MONGODB_MAX_PUBLICATION_ATTEMPTS` | 默认 `16` |
| `DSH_FILES_MONGODB_SYNC_INTERVAL_MS` | 默认 `2000` |
| `DSH_FILES_MONGODB_MAX_SYNC_FILE_BYTES` | 默认 `268435456` |
| `DSH_FILES_MONGODB_MAX_SYNC_ENTRIES` | 默认 `10000` |

Windows 桌面端可以将 [desktop-env.example.ps1](desktop-env.example.ps1) 复制到本机配置目录，设置连接串并正常退出已打开的 DSH，再从设置了变量的同一个 PowerShell 窗口启动桌面应用。部署为服务时，通过服务进程传入相同的启动变量。官方 DSH 的项目和 DSH Home `.env` 会拒绝 `DSH_` 变量。[官方启动环境规则](https://github.com/deepseek-ai/deepseek-harness/blob/38a6a5c965aa99ab525161efb7cc5cf1fe62fced/packages/boot/app-boot/src/index.ts#L158)

```powershell
. 'C:\DSH-Config\fs-mongodb.ps1'
Start-Process -FilePath "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe"
```

不同命名空间应使用独立的本机工作目录。命名空间用于应用层隔离，MongoDB 的数据库角色负责底层权限。Profile 中的显式覆盖优先于包内的选择规则。

## 公开接口

- 根导出和 `/fs`、`/attachments`、`/account-attachments` 提供 Cordis 装配；`/store` 导出 `MongoFileStore` 和 `MongoFileStoreOptions`。

本包 `/store` 的 `MongoFileStore` 提供 ready、head、get、readRange、list、put、delete、close。返回字节是 Uint8Array，允许 Node Buffer 子类型。写入支持 `{absent:true}` 或 `{version:已观察版本}`；删除必须提供版本。非法路径、过时版本和超限内容明确拒绝。

## 工作区、附件与执行

企业 Profile 在中央服务装配 `dsh-plugin-fs-mongodb/account-attachments`，按 `platform.attachmentScope.v1` 提供的已授权账号和会话保存 GridFS 对象。该装配项使用中央 MongoDB 文件连接，个人 SSH 执行进程只通过中央授权接口使用附件。独立桌面 Profile 仍可使用 `/fs` 和 `/attachments`。

同一选中文件后端可以保存代码、文档、生成文件及聊天图片/上传附件，分别使用内部键前缀。原有 `/fs`、`/attachments`、托管目录和附件传输能力保留；统一服务器通过受限文件网关为用户运行时提供文件服务，不向运行时下发全局数据库/S3秘密。

托管目录是执行时的本地材料化工作目录；持久对象由所选文件供应商保存。Shell、终端与进程由执行供应商负责：Web 使用配置的 SSH 远程环境，桌面执行代理使用本机环境。选择文件后端本身不会创建终端或改变执行位置。

## 验证

`plugins/dev.ps1 -Action build -Plugin fs-mongodb` 构建归档所用的代码与 bundle 配置。使用 `DSH_TEST_MONGODB_URL` 运行现有测试时，应选用专用测试库。测试覆盖二进制与附件读写、文件版本条件、托管目录和命名空间隔离。
