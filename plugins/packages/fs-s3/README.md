# S3 文件存储

`dsh-plugin-fs-s3` 使用官方 DSH `0.2.2-rc.3`。它使用 AWS S3 或兼容服务保存项目文件和聊天附件。使用预建的存储桶、专用前缀和命名空间。存储服务须支持带 `If-Match` 和 `If-None-Match` 的条件 PUT，删除操作也通过受版本保护的对象记录完成。[Amazon S3 条件写入](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)

## 配置与选择

在官方 DSH 的插件管理中安装本插件的 `.tgz`，由启动 DSH Host 的进程传入环境变量。Windows 桌面端可以复制 [PowerShell 配置示例](desktop-env.example.ps1) 到本机私有目录，填写变量，在同一个 PowerShell 窗口执行配置文件并启动桌面端。先正常退出已经打开的 DSH。官方 DSH 的项目及 DSH Home `.env` 会拒绝 `DSH_` 变量。[官方启动环境规则](https://github.com/deepseek-ai/deepseek-harness/blob/38a6a5c965aa99ab525161efb7cc5cf1fe62fced/packages/boot/app-boot/src/index.ts#L158)

```powershell
. 'C:\DSH-Config\fs-s3.ps1'
Start-Process -FilePath "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe"
```

| 变量 | 用途或默认值 |
| --- | --- |
| `DSH_FILES_BACKEND` | 显式指定 `s3`。若仅配置 S3 一种文件供应商，则设置 `DSH_FILES_S3_BUCKET` 即可自动选择 S3。 |
| `DSH_FILES_S3_BUCKET` | 已创建的存储桶，启用时必填。 |
| `DSH_FILES_S3_ACCESS_KEY_ID` | Access key ID，启用时必填。 |
| `DSH_FILES_S3_SECRET_ACCESS_KEY` | Secret access key，启用时必填。 |
| `DSH_FILES_S3_SESSION_TOKEN` | 临时凭据使用的 session token。 |
| `DSH_FILES_S3_ENDPOINT` | S3 兼容服务的 HTTP 或 HTTPS 地址。AWS S3 使用 SDK 的标准地址。 |
| `DSH_FILES_S3_FORCE_PATH_STYLE` | `true`、`false`、`1` 或 `0`。设置兼容服务地址时默认为 `true`，AWS S3 默认为 `false`。 |
| `DSH_FILES_S3_REGION` | 默认 `us-east-1`。 |
| `DSH_FILES_S3_PREFIX` | 对象前缀，默认 `dsh`。 |
| `DSH_FILES_S3_NAMESPACE` | 默认使用当前 profile 名称。 |
| `DSH_FILES_S3_WORKSPACE_ROOT` | 本机绝对目录，默认使用 DSH Home 下的 `workspaces/s3/<namespace>`。 |
| `DSH_FILES_S3_WORKSPACE_ID` | 工作区标识，默认 `workspace`。 |
| `DSH_FILES_S3_SYNC_INTERVAL_MS` | 工作目录同步间隔，默认 `2000`。 |
| `DSH_FILES_S3_MAX_SYNC_FILE_BYTES` | 单文件同步大小上限，默认 `268435456`。 |
| `DSH_FILES_S3_MAX_SYNC_ENTRIES` | 一次目录扫描的项目数上限，默认 `10000`。 |

服务启动时核验存储桶的访问权限和条件写入能力。会话持久化使用独立的供应商选择。

各工作区可以用不同凭据和存储前缀划分权限。合作部署时，可信服务器根据用户身份确定存储范围和项目目录。

## 公开接口

- 根入口注册 S3 文件存储服务。/store 提供 S3FileStore。
- /fs 和 /attachments 提供工作区文件和附件适配。/account-attachments 提供账号和会话范围内的企业附件适配。
- 文件支持按范围读取和条件写入。删除要求匹配已读版本。非法路径和超限内容会被拒绝。

## 工作区、附件与执行

同一文件后端使用独立键前缀保存工作区文件和聊天附件。中央服务判断账号和会话归属，执行环境通过授权接口读取附件。

托管目录是执行时的本地材料化工作目录；持久对象由所选文件供应商保存。Shell、终端与进程由执行供应商负责：Web 使用配置的 SSH 远程环境，桌面执行代理使用本机环境。选择文件后端本身不会创建终端或改变执行位置。

中央企业 Profile 可装配 `dsh-plugin-fs-s3/account-attachments`，在同一作用域替换 `attachment-s3`，并使用 `platform.attachmentScope.v1` 读取已授权的账号和会话。图片、文件清单、文件块和临时文件路径按账号及会话隔离。中央进程使用 `fileStorageS3` 操作 S3，在执行机上使用附件不需要存储凭据。

## 验证

在项目根目录通过 plugins/dev.ps1 构建 fs-s3。存储测试使用独立测试前缀，覆盖二进制读写、条件写入、工作区物化和附件隔离。
