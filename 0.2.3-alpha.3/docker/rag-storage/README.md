# SSH 主机上的知识库原件

文件服务运行在 SSH 执行主机的 Docker 引擎上。Web 与文件服务通过双向 TLS 通信。一个文件服务及其卷对应一个 RAG 数据空间。数据库、向量存储和原件可以分别部署。

| 资料 | SSH 主机上文件服务所见的路径 | SSH 工作区所见 |
| --- | --- | --- |
| 公共库 | `/home/.rag/<库 ID>/<文档 ID>.<扩展名>` | 所有 SSH 账号都能读取同一份原件，内核以只读方式挂载该卷 |
| 成员私有库 | `/home/<SSH 用户名>/.rag/<库 ID>/<文档 ID>.<扩展名>` | 家目录中保留受保护的空目录，库所有者经知识库工具或页面预览原件 |
| root 私有库 | `/root/.rag/<库 ID>/<文档 ID>.<扩展名>` | root 工作区挂载独立的只读空目录，原件只挂入文件服务 |

只有 RAG 文件服务持有原件卷的可写挂载。公共原件权限为 0444，私有原件为 0400。普通成员家目录由独立的离线进程保护 `.rag` 目录项。它仅能接触工作区卷和目录回执。永久删除账号时，退场流程先封存家目录，再释放对应的空目录。私有原件继续按 RAG 的归档期限清理。

## 部署

新部署先安装并启用本版本的 `ui-rag`，启动 Web 让插件生成数据空间 ID。使用 PostgreSQL 时，在业务库的 `kv_globals` 表中按当前 Profile 的持久化命名空间和 `unit = 'ui_rag'` 查找记录，读取 `value` 中的 `namespace` UUID。已有部署沿用原 UUID。完成以下配置后再上传文档。

1. 在 SSH 主机准备好本版本的 Web 基础镜像。在此目录运行 `docker build --pull=false -t dsh-rag-storage:0.2.3-alpha.3 .`。选择私有部署目录创建证书，例如 `sh issue-identity.sh /srv/dsh-admin/rag-identity dsh-rag-store`。妥善保管签发密钥，给 Web 分发 `client/`，给原件服务分发 `server/`。
2. 从当前 RAG 配置读取已有的持久化 `namespace`，备份原件及 Profile 清单。在同一 Docker 引擎运行 `sh start.sh <namespace> /srv/dsh-admin/rag-identity/server debian`。脚本创建内部网络、三个原件卷和家目录保护服务。已部署的服务可以用 Docker 的 restart 操作重启。
3. 标准新建 SSH 容器已包含三个只读挂载。已有的标准 Debian 执行容器使用 `python3 attach-ssh.py` 切换。它检查原挂载和账号家目录回执，保留本地 SSH 镜像及原容器，复用原有主机密钥、账号、端口和工作区卷。如果已有旧个人 SSH 原件，先用上一版 RAG 的迁移流程逐份接管并核对，清理已确认的历史空目录，再切换挂载。
4. 将 `client/` 内的 `endpoint`、`ca.crt`、`client.crt`、`client.key` 放在 Web 的 `$DSH_HOME/ui-rag-transport/`，限制为运行 Web 的账号可读。将用户实际访问 Web 的源地址写入同目录的 `web-origin`，例如 `http://127.0.0.1:3080`。多台客户端使用中央站点时填写它们都能访问的站点地址。
5. 同一 Docker 引擎上，将 Web 连接到 `dsh-rag-storage` 内部网络，并在上述配置目录写入标记文件 `docker-network`。本版本镜像从默认路由网卡选择 Web 监听地址。旧镜像升级时须同时更新这个启动参数，以便在两张网卡上重启。SSH 与 Web 分处不同物理服务器时，为 Web 提供可达的专用 TLS 地址，签发与其主机名一致的证书，填写 `endpoint`。
6. 确认 RAG 和用户工作区插件均已启用，重启 Web。服务逐份写入 SSH 主机，读回校验大小和 SHA-256，核对成功后才清理旧原件并登记新位置。恢复时继续处理未完成的记录。用普通账号读取公共文件，分别用所有者和其他账号打开私有引用，再核对文档 ID、分块版本及向量数量。

备份应涵盖 `dsh-rag-public`、`dsh-rag-private-homes`、`dsh-rag-root` 和对应的业务数据库。执行主机的 Docker 管理权及存储证书由部署方保管。普通用户和智能体使用 SSH 工作区身份。
