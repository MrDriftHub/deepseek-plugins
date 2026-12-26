# 工作区 SSH

在 Web 服务中为每个已授权账号建立独立的 Linux 执行环境。只使用安装的官方依赖和 Cordis 服务。SSH 地址、私钥和主机指纹只在服务端读取。

中央服务保存账号的工作区和会话归属。固定部署管理员 UUID 使用执行机 root、`/root/default` 工作区及 root 项目执行权限。其余账号的目录取认证系统确认的登录名，例如 `codex` 使用 `/home/codex/default`，默认工作区显示为 `codex`。SSH 内部继续使用按账号 ID 稳定推导的独立非 root Linux 用户，目录由该账号的受管 UID 拥有。普通成员提升为平台管理员后，仍使用原非 root 用户和目录。

## SSH 连接配置

Web 从 [部署配置](../../../docker/dsh/.env.example) 读取一台执行机。所有账号共用其地址、端口和主机指纹。插件不注册设置页面、账号分配接口或存储契约。

| 环境变量 | 说明 |
| --- | --- |
| `DSH_SSH_HOST` | Web 可达的主机名或 IP |
| `DSH_SSH_HOST_KEY_SHA256` | 执行机主机公钥指纹，含 `SHA256:` 前缀 |
| `DSH_SSH_PORT` | 可选，默认 22 |
| `DSH_SSH_ARCHIVE_DIRECTORY` | 可选。启用已删除成员主目录归档时，填写执行机上 root 拥有、权限为 `0700` 的专用绝对目录 |

[连接配置](src/deployment.ts) 从镜像指定的 `DSH_CONFIG_DIR` 读取 `ssh-root` 和 `ssh-member` 两份不同的私钥。执行机将管理员公钥授权给 root，成员公钥保存为 `/etc/dsh/member.pub`，首次使用时写入 `/etc/ssh/dsh-authorized-keys/<Linux 用户名>`。详见 [部署步骤](../../../docker/README.md#配置执行环境)。

使用配套 Debian 镜像时，将 `/home`、`/root` 和 `/var/lib/dsh` 分别挂载到可写持久卷。镜像里的 `dsh-accounts` 在账号锁内分配 UID、GID，记录主目录和授权状态，容器启动时按原分配恢复。用户目录通过归属和权限校验后才允许登录。归档删除会撤销授权，已分配的编号不再交给新用户。已部署站点先导入原执行机的身份数据，不能拿空状态卷直接接管已有成员目录。外部 SSH 主机沿用系统账号管理。

`DSH_AUTH_DEPLOYMENT_ADMIN_ID` 与认证插件共用固定 UUID。未配置执行机时 Web 可启动，远端功能不可用。配置不完整、密钥重复、指纹不匹配或沙箱校验失败时拒绝执行。

## 服务边界

| 服务 | 使用场景 |
| --- | --- |
| `platform.workspaceExecution` | 工作区控制器验证身份、准备目录、打开执行作用域。作用域按账号绑定，调用方负责释放。 |
| `platform.accountFiles` | 聊天、技能和知识库通过 `withFiles` 在账号主目录内读写。回调内的 `sessionFiles` 按会话路径传输和校验附件。普通聊天只接受 `~/.tmp/YYYY-MM-DD/session-<UUID>/<内容摘要>[.扩展名]`，逐层核验目录归属和私有权限。`ensurePrivateDirectory` 创建私有子目录。共享原件通过 `withSharedFiles` 限制在 `/home/.rag`，业务层先核验资源权限。 |
| `platform.memberHomeArchive` | 配置归档目录后，由工作区生命周期服务凭删除记录触发归档和清理。 |

账号由 `userAuth` 授权，是否允许首次准备目录由 `platform.sessionOwnership` 判断。文件回调结束或连接断开后，已签发的文件句柄失效。只需要文件操作的插件应使用文件服务。

## 源码目录

- `src/workspace-execution.ts` 装配服务，核验账号与首次准备权限。`src/scope.ts` 管理每次授权的 SSH 作用域和释放流程。
- `src/account/` 校验账号和 Linux 身份，维护主目录准备、校验及归档所需的命令和互斥锁。
- `src/files/` 提供账号文件、共享文件和会话附件访问，校验作用域、路径及文件完整性。
- `src/commands/` 生成远端文件操作的参数与脚本，供工作区搜索、文件服务和原生文件适配器使用。
- `src/native/` 对接 SSH 连接、文件系统、进程、终端与沙箱。`native/worker` 和 `native/runtime` 是 Web 隔离运行时的公开入口。

## 远端与 Web 的分工

`openSshExecutionScope` 按账号创建独立的 SSH 连接。默认使用 Debian 13，通过账号专属的 SSH 与 SFTP 通道访问文件和执行系统命令，不在工作区安装 DSH、上传脚本文件或运行常驻代理。Bash 和文件写入按会话策略使用 Landlock 和 seccomp。缺少必要的系统能力时拒绝启动。

Workflow 和 PTC 的官方 Node 运行时在 Linux Web 容器内执行。每个进程使用独立临时目录，无法直接打开远端路径。启动时将已安装的官方 Node PTC 入口逐字节复制到私有只读文件 `process.mjs`，临时工作目录与该文件分开授权。隔离进程无权改写入口或直接读取 Web Profile，启动失败和进程结束时均清理临时目录。工作区文件和命令通过已授权的工具及子智能体访问。Web 镜像需提供系统 Python 3、`python3-seccomp` 与 Landlock。

远端需启用 SSH 和 SFTP，并提供系统 Python 3.11 或更高版本、`python3-seccomp`、Landlock 和 `setpriv`。SFTP 解析现有路径。文件预览、附件传输和原子写入通过 SSH 数据流完成，按目录描述符校验路径。远端无需 Node.js、DSH helper 或 PTC 启动文件。

`workspace-write` 下，SSH 沙箱命令允许写入当前账号主目录里的 `.cache/` 和 `.config/libreoffice/`。由账号作用域提供主目录，按登录 UID 核对归属和权限，逐级固定目录句柄并拒绝符号链接。此授权不覆盖其他配置、其他用户的同名目录或只读模式。

交互终端使用 SSH 伪终端，当前会话授权及工作目录检查由原生终端接口负责，实际启动仍由该会话的 SSH 连接完成。取消或断线后，操作按连接错误处理，其他账号和会话的连接各自独立。

通过可选服务 `monitoring.events` 记录执行环境准备失败和连接建立后的意外中断。账号作用域主动销毁不会产生中断事件。上报仅传递可信账号标识和固定错误码、说明，不传端点、密钥、参数和原始错误。
