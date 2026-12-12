# DeepSeek Harness 0.2.2-rc.3

## 部署

按[根 README 的 Windows 或 Shell 命令](../README.md)下载部署文件，版本号填 `0.2.2-rc.3`。在下载目录中按下表执行。

| 步骤 | Windows PowerShell | macOS / Linux |
| --- | --- | --- |
| 1. 本机构建镜像 | `./install.ps1` | `bash ./install.sh` |
| 2. 准备 SSH | `./prepare-ssh.ps1` | `bash ./prepare-ssh.sh` |
| 3. 首次创建配置 | `if (!(Test-Path .env)) { Copy-Item .env.example .env }` | `(umask 077; test -f .env || cp .env.example .env)` |
| 4. 填好配置后启动 | `./start.ps1` | `bash ./start.sh` |

在第 3 步填写管理员账号、固定 UUID、数据库连接和第 2 步输出的 SSH 配置。默认挂载当前目录；使用其他目录时，把同一个路径传给 `prepare-ssh` 和 `start`，并将 `.env` 放在该目录。[环境变量模板](docker/.env.example)

已有部署可重新运行 `prepare-ssh`，将输出中的 `DSH_EXECUTION_NODE`、`DSH_EXECUTION_PTC_BOOTSTRAP` 和 `DSH_EXECUTION_PTC_BOOTSTRAP_SHA256` 填入 `.env`，使 `workflow` 和 PTC 模式的 `run_code` 在账号的 SSH 环境执行。自管的两个 SSH 目标需使用相同的远端 Node 路径和匹配本版本的 PTC 启动文件，工作账号只读。

启动后打开 [http://127.0.0.1:3080](http://127.0.0.1:3080)。执行 `docker exec deepseek-harness dsh --version` 应输出 `0.2.2-rc.3`。默认安装 [Web Profile 清单](docker/profile/package.json) 中的 17 个插件，存储供应商由 `.env` 选择。

[知识库插件](plugins/packages/ui-rag/README.md) 按需安装。在 Web Profile 安装并启用本版本的 [ui-rag 归档](tgz/dsh-plugin-ui-rag-0.2.2-rc.3-0.1.40.tgz)。首次启动生成知识库数据空间 ID，随后按 [原件存储部署说明](docker/rag-storage/README.md) 配置 SSH 主机与 Web，完成后再上传文档。

[知识库测评](plugins/packages/ui-rag-eval/README.md) 从侧栏直接打开。启用知识库后可安装同版本的 [ui-rag-eval 归档](tgz/dsh-plugin-ui-rag-eval-0.2.2-rc.3-0.1.8.tgz)，默认显示综合大屏，支持按文档生成问题，题集和报告归当前账号所有，运行时可选单库、多库或全部已启用库。

需要[运行监测](plugins/packages/ui-rag-monitor/README.md)时，在知识库启用后安装同版本的 [ui-rag-monitor 归档](tgz/dsh-plugin-ui-rag-monitor-0.2.2-rc.3-0.1.1.tgz)。管理员可在知识库首页查看全局指标，库所有者可从库内查看本库记录。

### 归档迁移后的 Skills 和知识库 KV 记录

PostgreSQL 业务表完成迁移后，可按插件核对旧记录。以下命令从本版本的源码目录运行，沿用部署提供的环境变量 `DSH_PERSISTENCE_POSTGRES_URL`。将 `dsh` 和 `web` 替换为待处理 Profile 的业务 schema 和 namespace。安装依赖后，涉及 Skills 的核对需先构建插件。

```bash
pnpm --dir plugins --filter dsh-plugin-ui-skills run build
node plugins/scripts/archive-plugin-kv.mjs check --schema dsh --namespace web --plugin skills
node plugins/scripts/archive-plugin-kv.mjs check --schema dsh --namespace web --plugin rag
```

`check` 使用只读事务。`source.*` 是旧记录数，`skills.*` 和 `rag.*` 是核对通过的可归档记录数，`retained.*` 是会留在原处的记录。Skills 核对商店元数据、ZIP、图标、安装记录及历史计数。RAG 核对知识库、文档和分块，保留现用的导入队列、检索排除项、向量位置以及无法和当前版本对应的旧记录。

确认旧版写入实例均已停用后，用 `archive` 将核对通过的行写入一个新备份文件，并在同一数据库事务中移走这些旧行。将路径改为已存在的私有备份目录下的新文件。文件包含原始数据；请按业务备份管理。每次执行需使用新文件名。

```bash
node plugins/scripts/archive-plugin-kv.mjs archive --schema dsh --namespace web --plugin skills --file /backup/skills-legacy.jsonl
```

需要恢复旧 KV 时，在原数据库、schema 和 namespace 下用相同的 `--plugin` 读取备份。工具核对 SHA-256 和行数，只补齐缺失行，遇到相同主键但内容不同会回滚整次恢复。新业务表、已增长的 Skills 计数和已发布的文档版本均独立保留。

```bash
node plugins/scripts/archive-plugin-kv.mjs restore --schema dsh --namespace web --plugin skills --file /backup/skills-legacy.jsonl
```

## 开发

从本版本目录运行。插件源码在 `plugins/packages/`。使用 Node.js 24.9 及以上版本。构建知识库插件需使用 24.22.3 及以上的 24.x，或 26.13.1 及以上版本。使用 pnpm 11.28.5，以下以 `harness-patches` 为例。[插件开发与打包](plugins/README.md)

```bash
pnpm --dir plugins install --frozen-lockfile
node plugins/scripts/check-versions.mjs
pnpm --dir plugins --filter dsh-plugin-harness-patches run check
pnpm --dir plugins --filter dsh-plugin-harness-patches run pack
node plugins/scripts/check-packages.mjs harness-patches
```

`pack` 会运行插件的构建脚本，归档写入 `plugins/.cache/packages/`。验证通过后把相应归档放入 `tgz/base/` 或 `tgz/`，更新本版本 Web Profile 的文件名和插件版本。[Web Profile](docker/profile/package.json)

在 [Dockerfile](docker/Dockerfile) 中核对官方标签 `dsh-v0.2.2-rc.3` 和对应提交。修改完成后，用本版本的 `docker/install.ps1` 或 `docker/install.sh` 重新构建，并使用独立部署目录验证登录和文件读写。

### 高级操作

<details>
<summary>SSH 执行机配置与镜像交付</summary>

### SSH 执行环境

> 中央 DSH 和 Debian 执行机都使用 Docker 默认 bridge。以下命令在 Mac 终端执行，`docker exec` 会在容器内执行指定命令。已有 `debian` 容器时，可直接检查 SSH 和中央服务的配置。

#### 1. 拉取官方 Debian 镜像

已有 `debian:latest` 或 `debian:ssh`，直接执行镜像检查命令。

```bash
docker pull debian:latest
docker image inspect debian:latest --format '{{.Os}}/{{.Architecture}}'
```

#### 2. 创建 Debian 容器并指定挂载

`/etc` 保存 Linux 账号、授权配置和 SSH 主机密钥。`/root` 和 `/home` 保存工作区。将这些目录放在 Docker 的 Linux 命名卷上。`shared/` 是从 Mac 挂给 Debian 的只读交换目录。Node 和 helper 安装在容器可写层，保存镜像时会一起打包。

```bash
DSH_EXECUTION_DIR="$HOME/docker-data/debian"
mkdir -p "$DSH_EXECUTION_DIR/shared"
install -d -m 0700 "$DSH_EXECUTION_DIR/client-ssh"

for volume in debian-etc debian-root debian-home; do
  docker volume create "$volume"
done

docker run -d --pull=never \
  --name debian --hostname debian --restart unless-stopped \
  -p 127.0.0.1:2222:22 \
  --mount type=volume,source=debian-etc,target=/etc \
  --mount type=volume,source=debian-root,target=/root \
  --mount type=volume,source=debian-home,target=/home \
  --mount "type=bind,source=$DSH_EXECUTION_DIR/shared,target=/mnt/shared,readonly" \
  debian:latest sh -ec '
    if ! command -v sshd >/dev/null; then
      apt-get update
      DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        openssh-server ca-certificates curl xz-utils ripgrep
    fi
    chmod 0700 /root
    install -d -m 0700 /root/.ssh /root/default
    install -d -m 0755 /run/sshd /etc/dsh /etc/ssh/dsh-authorized-keys
    ssh-keygen -A
    exec /usr/sbin/sshd -D -e -f /dev/null \
      -o HostKey=/etc/ssh/ssh_host_ed25519_key \
      -o UsePAM=yes -o PermitRootLogin=prohibit-password \
      -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no \
      -o AllowAgentForwarding=no -o AllowTcpForwarding=local \
      -o AllowStreamLocalForwarding=local \
      -o "AuthorizedKeysFile=.ssh/authorized_keys /etc/ssh/dsh-authorized-keys/%u"
  '
docker logs debian
```

日志出现 `Server listening` 后继续。`ssh-keygen -A` 会生成执行机的 SSH 主机密钥，后续启动沿用已存在的密钥。

#### 3. 生成 SSH 密钥并安装 helper

在 Mac 生成维护和成员两套密钥。维护公钥写入 `/root/.ssh/authorized_keys`，成员公钥写入 `/etc/dsh/member.pub`，供 DSH 首次创建成员时使用。两个私钥留在连接端。已有有效密钥时沿用现有文件。

```bash
ssh-keygen -t ed25519 -N '' -C dsh-maintenance -f "$DSH_EXECUTION_DIR/client-ssh/id_ed25519"
ssh-keygen -t ecdsa -b 256 -N '' -C dsh-member -f "$DSH_EXECUTION_DIR/client-ssh/id_ecdsa"

docker exec -i debian sh -ec 'umask 077; cat > /root/.ssh/authorized_keys' \
  < "$DSH_EXECUTION_DIR/client-ssh/id_ed25519.pub"
docker exec -i debian sh -ec 'umask 022; cat > /etc/dsh/member.pub' \
  < "$DSH_EXECUTION_DIR/client-ssh/id_ecdsa.pub"
```

从 Debian 取出主机公钥，生成 `known_hosts`，分别记录 Mac 和中央容器使用的地址。SSH 检查应输出 `root` 和 `debian`。

```bash
ssh_host="$(docker inspect debian --format '{{.NetworkSettings.Networks.bridge.IPAddress}}')"
docker exec debian cat /etc/ssh/ssh_host_ed25519_key.pub |
  awk -v host="$ssh_host" '{print "[127.0.0.1]:2222", $1, $2; print host, $1, $2}' \
  > "$DSH_EXECUTION_DIR/client-ssh/known_hosts"

ssh -F /dev/null -p 2222 -i "$DSH_EXECUTION_DIR/client-ssh/id_ed25519" \
  -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes \
  -o "UserKnownHostsFile=$DSH_EXECUTION_DIR/client-ssh/known_hosts" \
  root@127.0.0.1 'id -un; hostname'
```

安装 Node.js `24.12.0` 和与当前 DSH 镜像匹配的官方 SSH helper。

```bash
docker exec -i debian sh -se <<'SH'
case "$(dpkg --print-architecture)" in
  amd64) arch=x64 ;;
  arm64) arch=arm64 ;;
  *) echo "未覆盖的架构" >&2; exit 1 ;;
esac
archive="node-v24.12.0-linux-$arch.tar.xz"
url="https://nodejs.org/dist/v24.12.0"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
cd "$tmp"
curl -fsSLO "$url/$archive"
curl -fsSLO "$url/SHASUMS256.txt"
awk -v name="$archive" '$2 == name' SHASUMS256.txt > node.sha256
sha256sum -c node.sha256
tar -xJf "$archive" -C /usr/local --strip-components=1
mkdir -p /opt/dsh/ssh-runtime
npm install --prefix /opt/dsh/ssh-runtime --save-exact --no-audit --no-fund \
  @deepseek-ai/dsh-ssh@0.2.2-rc.3
node --version
SH
```

#### 4. 配置中央 DSH 并验证

把两把私钥和 `known_hosts` 放入中央 DSH 的 `ssh/`。首次部署用下面的命令，已有部署应保留与执行机授权匹配的私钥。`HostName` 使用 Debian 在默认 bridge 上的 IP，端口为 `22`。`config`、`known_hosts` 和私钥须能被中央容器的 UID 1000 读取。

```bash
DSH_DEPLOY_DIR="$HOME/docker-data/deepseek-harness"
install -d -m 0700 "$DSH_DEPLOY_DIR/ssh"
install -m 0600 "$DSH_EXECUTION_DIR/client-ssh/id_ed25519" "$DSH_DEPLOY_DIR/ssh/id_ed25519"
install -m 0600 "$DSH_EXECUTION_DIR/client-ssh/id_ecdsa" "$DSH_DEPLOY_DIR/ssh/id_ecdsa"
install -m 0600 "$DSH_EXECUTION_DIR/client-ssh/known_hosts" "$DSH_DEPLOY_DIR/ssh/known_hosts"

umask 077
cat > "$DSH_DEPLOY_DIR/ssh/config" <<EOF
Host dsh-local-maintenance
  HostName $ssh_host
  Port 22
  IdentityFile /home/node/.ssh/id_ed25519
  IdentitiesOnly yes

Host dsh-local-execution
  HostName $ssh_host
  Port 22
  IdentityFile /home/node/.ssh/id_ecdsa
  IdentitiesOnly yes
EOF
```

将下列命令输出的项目填到 `$DSH_DEPLOY_DIR/.env`。创建该文件时参考 [环境变量模板](docker/.env.example)。中央 Web Profile 需启用用户环境插件，部署管理员 UUID 填入 `DSH_AUTH_DEPLOYMENT_ADMIN_ID`。首次部署可用 `uuidgen` 生成该 UUID，后续沿用同一值。

```bash
helper=/opt/dsh/ssh-runtime/node_modules/@deepseek-ai/dsh-ssh/lib/helper.js
helper_sha="$(docker exec debian sha256sum "$helper" | awk '{print $1}')"
cat <<EOF
DSH_EXECUTION_MEMBER_HOST=dsh-local-execution
DSH_EXECUTION_ADMINISTRATOR_HOST=dsh-local-maintenance
DSH_EXECUTION_HELPER=$helper
DSH_EXECUTION_HELPER_SHA256=$helper_sha
DSH_EXECUTION_NODE=/usr/local/bin/node
DSH_EXECUTION_AUTHORIZED_KEYS_SOURCE=/etc/dsh/member.pub
DSH_EXECUTION_AUTHORIZED_KEYS_DIRECTORY=/etc/ssh/dsh-authorized-keys
EOF
```

完成下方首次部署并启动中央容器后，验证它能通过维护连接登录 Debian。

```bash
docker exec deepseek-harness sh -ec '
  ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=5 \
    -l root "$DSH_EXECUTION_ADMINISTRATOR_HOST" "id -un; hostname"
'
```

在 DSH Web 中分别用管理员和普通成员打开终端，执行 `id -un` 和 `pwd`。管理员使用 `/root/default`，普通成员使用对应 Linux 账号的 `/home/<Linux 用户名>/default`。验证各自的工作区写入和重启回读，并重新以普通成员登录 SSH，确认无法进入 `/root` 和 `/root/default`、打开 SSH 主机私钥或写入授权目录。

### 保存和交付 SSH 镜像

> 如果你是开发需要更新SSH镜像，现场的依赖不够智能体用了，则用这种方式构建镜像。

#### 1. 保存为 `debian:ssh`

在现有 Debian 容器中安装并验证所需的系统依赖。提交前确认容器可写层没有私钥或令牌。`docker commit` 保存可写层，账号、工作区和 SSH 主机密钥继续由挂载保存。

```bash
docker diff debian
docker commit debian debian:ssh
docker image inspect debian:ssh --format '{{.Id}} {{.Os}}/{{.Architecture}}'
```

#### 2. 保留现有挂载切换镜像

以下是当前部署的挂载。先确认 `debian-before-ssh` 名称可用。若按上面的空白环境流程创建，沿用当时的三个卷和共享目录，在创建命令中将镜像改为 `debian:ssh`。若旧部署仍将 `/root`、`/etc/ssh` 或 `/etc/dsh` 绑定到 Mac，先停机迁移这些目录的文件、所有权和权限到对应的 Linux 命名卷，核对原主机密钥和成员授权后再切换。本机旧挂载未能落实 Linux 目录权限。

```bash
DSH_EXECUTION_DIR="$HOME/docker-data/debian"
docker volume inspect dsh-execution-accounts dsh-execution-workspaces \
  dsh-execution-administrator dsh-execution-ssh dsh-execution-policy >/dev/null
docker stop debian
docker rename debian debian-before-ssh

docker run -d --pull=never \
  --name debian --hostname debian --restart unless-stopped \
  -p 127.0.0.1:2222:22 \
  --mount type=volume,source=dsh-execution-accounts,target=/etc \
  --mount type=volume,source=dsh-execution-workspaces,target=/home \
  --mount type=volume,source=dsh-execution-administrator,target=/root \
  --mount type=volume,source=dsh-execution-policy,target=/etc/dsh \
  --mount type=volume,source=dsh-execution-ssh,target=/etc/ssh \
  --mount "type=bind,source=$DSH_EXECUTION_DIR/shared,target=/mnt/dsh-shared,readonly" \
  debian:ssh sh -ec '
    install -d -m 0755 /run/sshd /etc/ssh/dsh-authorized-keys
    ssh-keygen -A
    exec /usr/sbin/sshd -D -e -f /dev/null \
      -o HostKey=/etc/ssh/ssh_host_ed25519_key \
      -o UsePAM=yes -o PermitRootLogin=prohibit-password \
      -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no \
      -o AllowAgentForwarding=no -o AllowTcpForwarding=local \
      -o AllowStreamLocalForwarding=local \
      -o "AuthorizedKeysFile=.ssh/authorized_keys /etc/ssh/dsh-authorized-keys/%u"
  '

docker inspect debian --format '{{.Config.Image}} {{.HostConfig.NetworkMode}} {{.NetworkSettings.Networks.bridge.IPAddress}}'
docker exec debian /usr/local/bin/node --version
docker exec debian sha256sum /opt/dsh/ssh-runtime/node_modules/@deepseek-ai/dsh-ssh/lib/helper.js
```

使用原有私钥重跑 SSH 验证。如果 bridge IP 变化，重新生成 `known_hosts` 并更新中央 `ssh/config` 的 `HostName`。如果 helper 摘要变化，更新中央 `.env` 并重新创建中央容器。验证 SSH 和 Web 工作区后，可删除停着的 `debian-before-ssh`。

新容器已创建但验证失败时，执行以下命令回退。两个容器共用同一套数据，停掉新容器后再启动旧容器。

```bash
docker stop debian
docker rm debian
docker rename debian-before-ssh debian
docker start debian
```

#### 3. 发送方导出镜像

发送 `debian-ssh.tar` 和 `debian-ssh.tar.sha256`。镜像架构须与接收方的 Docker 环境匹配。接收方自行创建卷、工作区和密钥。

```bash
docker image inspect debian:ssh --format '{{.Os}}/{{.Architecture}}'
docker save -o debian-ssh.tar debian:ssh
shasum -a 256 debian-ssh.tar > debian-ssh.tar.sha256
```

#### 4. 接收方导入镜像并启动空白容器

在收到镜像归档的目录执行。接收方首次启动使用自己的空卷。若空卷缺少 OpenSSH 的 PAM 配置，容器会通过 Debian 软件源补齐。

```bash
shasum -a 256 -c debian-ssh.tar.sha256
docker load -i debian-ssh.tar
docker image inspect debian:ssh --format '{{.Os}}/{{.Architecture}}'

DSH_EXECUTION_DIR="$HOME/docker-data/debian"
mkdir -p "$DSH_EXECUTION_DIR/shared"
install -d -m 0700 "$DSH_EXECUTION_DIR/client-ssh"
for volume in debian-etc debian-root debian-home; do
  docker volume create "$volume"
done

docker run -d --pull=never \
  --name debian --hostname debian --restart unless-stopped \
  -p 127.0.0.1:2222:22 \
  --mount type=volume,source=debian-etc,target=/etc \
  --mount type=volume,source=debian-root,target=/root \
  --mount type=volume,source=debian-home,target=/home \
  --mount "type=bind,source=$DSH_EXECUTION_DIR/shared,target=/mnt/shared,readonly" \
  debian:ssh sh -ec '
    if [ ! -s /etc/pam.d/sshd ]; then
      apt-get update
      DEBIAN_FRONTEND=noninteractive apt-get install -y --reinstall \
        -o Dpkg::Options::=--force-confmiss openssh-server ca-certificates
    fi
    chmod 0700 /root
    install -d -m 0700 /root/.ssh /root/default
    install -d -m 0755 /run/sshd /etc/dsh /etc/ssh/dsh-authorized-keys
    ssh-keygen -A
    exec /usr/sbin/sshd -D -e -f /dev/null \
      -o HostKey=/etc/ssh/ssh_host_ed25519_key \
      -o UsePAM=yes -o PermitRootLogin=prohibit-password \
      -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no \
      -o AllowAgentForwarding=no -o AllowTcpForwarding=local \
      -o AllowStreamLocalForwarding=local \
      -o "AuthorizedKeysFile=.ssh/authorized_keys /etc/ssh/dsh-authorized-keys/%u"
  '
docker logs debian
docker exec debian /usr/local/bin/node --version
```

日志出现 `Server listening` 后，接收方执行[生成 SSH 密钥并安装 helper](#3-生成-ssh-密钥并安装-helper)的前两组命令，生成自己的密钥并验证登录。Node 和 helper 随镜像交付。随后执行[配置中央 DSH 并验证](#4-配置中央-dsh-并验证)，填写接收方的部署管理员 UUID 并完成 Web 验证。

</details>

<details>
<summary>RC.3 本地重新构建与手动配置</summary>

### 手动构建和启动

以下命令在本版本目录 `0.2.2-rc.3/` 中执行。

#### 1. 构建镜像

从本版本目录执行。Dockerfile 使用 `node:24-bookworm-slim`，从私有源码仓库 `MrDriftHub/deepseek-harness` 拉取标签 `dsh-v0.2.2-rc.3` 并校验提交 `38a6a5c965aa99ab525161efb7cc5cf1fe62fced`。构建阶段用 pnpm 11.28.5 按官方锁文件安装依赖，用官方产物构建命令 `pnpm run build:official --scope artifacts --serial` 编译。镜像安装本次编译的 DSH 命令行、Web 应用和网页资源，其余运行依赖由 npm 按这些包声明的版本安装。部署时，Web Profile 加载本版本 `tgz/` 下选用的自研插件。[官方基线](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.3)

本机需要 Buildx 和 BuildKit 0.22 或更高版本。为私有源码仓库准备仅能读取仓库内容的 GitHub 令牌。在终端设置 `DSH_GITHUB_TOKEN` 后运行下面的命令。BuildKit 通过专用 Git 认证密钥在拉取源码时使用该值。[BuildKit 私有 Git 认证](https://docs.docker.com/build/building/secrets/#git-authentication-for-remote-contexts)

```bash
docker buildx build --load \
  --secret id=GIT_AUTH_TOKEN.github.com,env=DSH_GITHUB_TOKEN \
  --tag deepseek-harness:0.2.2-rc.3 - < ./docker/Dockerfile
```

若本机默认下载源超时，可在构建命令中加入 `--build-arg APT_MIRROR=http://mirrors.ustc.edu.cn --build-arg NPM_REGISTRY=https://registry.npmmirror.com`。APT 继续校验 Debian 签名，pnpm 按上游锁文件校验依赖。

已有专用于源码仓库的只读 SSH 部署密钥时，将它加载到专用 ssh-agent，并使用以下构建命令。两种认证方式都固定到上述提交。

```bash
docker buildx build --load --ssh default \
  --build-arg DSH_REPOSITORY=ssh://git@ssh.github.com:443/MrDriftHub/deepseek-harness.git \
  --tag deepseek-harness:0.2.2-rc.3 - < ./docker/Dockerfile
```

构建时会检查 `dsh --version` 是否输出 `0.2.2-rc.3`。构建后可用 `docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' deepseek-harness:0.2.2-rc.3` 查看源码提交。镜像内的 `/opt/dsh/licenses/` 保留上游许可文件。

可以只构建源码阶段，单独检查提交校验。在上面的构建命令中加入 `--target source --build-arg DSH_COMMIT=0000000000000000000000000000000000000000`，并移除 `--load` 与 `--tag` 及其镜像名。BuildKit 应报告期望提交与实际提交不匹配。

#### 2. 放置插件并修改配置文件

设置宿主机部署目录和插件归档来源。

```bash
DSH_DEPLOY_DIR="$HOME/docker-data/deepseek-harness"
DSH_PLUGIN_SOURCE_DIR="$PWD/tgz/base"
```

- `$DSH_DEPLOY_DIR/.env` 保存部署参数，参考 [环境变量模板](docker/.env.example)。
- `$DSH_DEPLOY_DIR/data/` 保存 DSH 数据。预装插件在 `data/profiles/web/package.json` 中引用并启用。
- `$DSH_DEPLOY_DIR/ssh/` 存放 SSH 客户端配置、私钥和 `known_hosts`。

下例仅用于调试七个 PostgreSQL Web 核心插件，演示归档挂载和清单的对应关系。要手动复现标准部署，从本版本的 `tgz/base/` 和 `tgz/` 复制 [Web Profile 模板](docker/profile/package.json) 引用的 17 个包，并使用完整模板。在单独的开发目录中运行以下示例。

```bash
mkdir -p "$DSH_DEPLOY_DIR/plugins"
cp \
  "$DSH_PLUGIN_SOURCE_DIR/dsh-plugin-fs-postgres-0.2.2-rc.3-0.0.31.tgz" \
  "$DSH_PLUGIN_SOURCE_DIR/dsh-plugin-persistence-postgres-0.2.2-rc.3-0.0.29.tgz" \
  "$DSH_PLUGIN_SOURCE_DIR/dsh-plugin-ui-model-0.2.2-rc.3-0.0.42.tgz" \
  "$DSH_PLUGIN_SOURCE_DIR/dsh-plugin-user-auth-0.2.2-rc.3-0.0.74.tgz" \
  "$DSH_PLUGIN_SOURCE_DIR/dsh-plugin-user-environment-0.2.2-rc.3-0.0.52.tgz" \
  "$DSH_PLUGIN_SOURCE_DIR/dsh-plugin-ui-plugin-manager-0.2.2-rc.3-0.0.24.tgz" \
  "$DSH_PLUGIN_SOURCE_DIR/dsh-plugin-harness-patches-0.2.2-rc.3-0.0.9.tgz" \
  "$DSH_DEPLOY_DIR/plugins/"
```

**修改 Web Profile 的 `package.json`**

文件路径是 `$DSH_DEPLOY_DIR/data/profiles/web/package.json`。调试上述七个核心插件时，空白开发目录可以使用以下精简清单。标准部署采用本版本的完整模板。

```json
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {
    "dsh-plugin-fs-postgres": "file:./bundles/dsh-plugin-fs-postgres-0.2.2-rc.3-0.0.31.tgz",
    "dsh-plugin-persistence-postgres": "file:./bundles/dsh-plugin-persistence-postgres-0.2.2-rc.3-0.0.29.tgz",
    "dsh-plugin-ui-model": "file:./bundles/dsh-plugin-ui-model-0.2.2-rc.3-0.0.42.tgz",
    "dsh-plugin-user-auth": "file:./bundles/dsh-plugin-user-auth-0.2.2-rc.3-0.0.74.tgz",
    "dsh-plugin-user-environment": "file:./bundles/dsh-plugin-user-environment-0.2.2-rc.3-0.0.52.tgz",
    "dsh-plugin-ui-plugin-manager": "file:./bundles/dsh-plugin-ui-plugin-manager-0.2.2-rc.3-0.0.24.tgz",
    "dsh-plugin-harness-patches": "file:./bundles/dsh-plugin-harness-patches-0.2.2-rc.3-0.0.9.tgz"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "dsh-plugin-fs-postgres",
        "dsh-plugin-persistence-postgres",
        "dsh-plugin-ui-model",
        "dsh-plugin-user-auth",
        "dsh-plugin-user-environment",
        "dsh-plugin-ui-plugin-manager",
        "dsh-plugin-harness-patches"
      ]
    }
  }
}
```

创建好 `$DSH_DEPLOY_DIR/data/profiles/web/` 并保存上述清单后，首次部署或更换插件归档时安装一次 Profile 依赖。容器以 UID 1000 运行，该账号需要能写入 `data/`，能读取插件归档和 SSH 凭据。

```bash
docker run --rm --name deepseek-harness \
  --mount "type=bind,source=$DSH_DEPLOY_DIR/data,target=/var/lib/dsh" \
  --mount "type=bind,source=$DSH_DEPLOY_DIR/plugins,target=/var/lib/dsh/profiles/web/bundles,readonly" \
  deepseek-harness:0.2.2-rc.3 \
  dsh plugin --profile web install --no-frozen-lockfile --ignore-scripts
```

#### 3. 启动容器并指定挂载路径

```bash
docker run -d --name deepseek-harness --init \
  --restart unless-stopped \
  --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:3080:3080 \
  --env-file "$DSH_DEPLOY_DIR/.env" \
  --mount "type=bind,source=$DSH_DEPLOY_DIR/data,target=/var/lib/dsh" \
  --mount "type=bind,source=$DSH_DEPLOY_DIR/plugins,target=/var/lib/dsh/profiles/web/bundles,readonly" \
  --mount "type=bind,source=$DSH_DEPLOY_DIR/ssh,target=/home/node/.ssh,readonly" \
  deepseek-harness:0.2.2-rc.3
```

#### 4. 前端访问地址

运行 `docker exec deepseek-harness dsh --version` 确认版本为 `0.2.2-rc.3`，再打开 Web。

[http://127.0.0.1:3080](http://127.0.0.1:3080)

</details>

<details>
<summary>离线更新插件</summary>

### 离线更新插件

以下以轨迹插件为例。先在联网的 `deepseek-harness` 网页上传并安装目标版本。联网端与离线端使用相同的镜像、容器架构和现有 Web Profile 依赖。安装完成后再复制缓存。更新已部署的插件前，在部署环境保留可用于回退的旧归档和对应 Profile 依赖清单。

#### 1. 复制 `.pnpm-store` 和 `pnpm-cache` 目录

在联网机器的本版本目录 `0.2.2-rc.3/` 中执行。`DSH_PLUGIN_TGZ` 填本次要交付的插件包。

```bash
DSH_DEPLOY_DIR="$HOME/docker-data/deepseek-harness"
DSH_PLUGIN_TGZ="$PWD/tgz/dsh-plugin-ui-trajectory-0.2.2-rc.3-0.1.9.tgz"
DSH_OFFLINE_DIR="$(mktemp -d)"

cp -R "$DSH_DEPLOY_DIR/data/.pnpm-store" "$DSH_OFFLINE_DIR/"
mkdir "$DSH_OFFLINE_DIR/pnpm-cache"
docker cp deepseek-harness:/home/node/.cache/pnpm/. "$DSH_OFFLINE_DIR/pnpm-cache/"
cp "$DSH_PLUGIN_TGZ" "$DSH_OFFLINE_DIR/"
```

如果联网容器已配置 `PNPM_CONFIG_CACHE_DIR`，把 `docker cp` 的源路径换成该变量指向的容器目录，保留结尾的 `/.`。

#### 2. 将插件和缓存文件上传到云盘

把插件 `.tgz` 和两个缓存目录打成一个压缩包。将 `cloud:` 换成已配置的 [rclone 远端](https://rclone.org/commands/rclone_copyto/)。

```bash
DSH_OFFLINE_TAR="$(basename "$DSH_PLUGIN_TGZ" .tgz).offline.tar.gz"
tar -czf "$DSH_DEPLOY_DIR/$DSH_OFFLINE_TAR" -C "$DSH_OFFLINE_DIR" \
  .pnpm-store pnpm-cache "${DSH_PLUGIN_TGZ##*/}"
rclone copyto "$DSH_DEPLOY_DIR/$DSH_OFFLINE_TAR" "cloud:deepseek-harness/$DSH_OFFLINE_TAR"
```

#### 3. 替换 `.pnpm-store` 和 `pnpm-cache` 目录

下载压缩包。完全断网时，在联网电脑下载后用移动介质把压缩包拷到离线机器的部署目录。在离线机器执行前两行设置变量，跳过 `rclone` 命令。

```bash
DSH_DEPLOY_DIR="$HOME/docker-data/deepseek-harness"
DSH_OFFLINE_TAR="dsh-plugin-ui-trajectory-0.2.2-rc.3-0.1.9.offline.tar.gz"
rclone copyto "cloud:deepseek-harness/$DSH_OFFLINE_TAR" "$DSH_DEPLOY_DIR/$DSH_OFFLINE_TAR"
```

在离线机器的部署目录内解压并检查文件，随后停止容器、备份旧缓存、替换目录。

```bash
DSH_OFFLINE_DIR="$(mktemp -d "$DSH_DEPLOY_DIR/.offline-plugin.XXXXXXXX")"
(
  set -e
  tar -xzf "$DSH_DEPLOY_DIR/$DSH_OFFLINE_TAR" -C "$DSH_OFFLINE_DIR"
  test -d "$DSH_OFFLINE_DIR/.pnpm-store/v11"
  test -d "$DSH_OFFLINE_DIR/pnpm-cache/v12"
  test -f "$DSH_OFFLINE_DIR/${DSH_OFFLINE_TAR%.offline.tar.gz}.tgz"
  mkdir "$DSH_OFFLINE_DIR/backup"

  docker stop deepseek-harness
  for dir in .pnpm-store pnpm-cache; do
    if [ -d "$DSH_DEPLOY_DIR/data/$dir" ]; then
      mv "$DSH_DEPLOY_DIR/data/$dir" "$DSH_OFFLINE_DIR/backup/"
    fi
  done
  mv "$DSH_OFFLINE_DIR/.pnpm-store" "$DSH_OFFLINE_DIR/pnpm-cache" "$DSH_DEPLOY_DIR/data/"
)
```

#### 4. 重启容器

在 `$DSH_DEPLOY_DIR/.env` 中设置以下三项，确保容器的 UID 1000 能写入两个缓存目录。

```dotenv
PNPM_CONFIG_OFFLINE=true
PNPM_CONFIG_STORE_DIR=/var/lib/dsh/.pnpm-store
PNPM_CONFIG_CACHE_DIR=/var/lib/dsh/pnpm-cache
```

已有容器使用以上配置时，启动第 3 步停止的容器。

```bash
docker start deepseek-harness
```

首次加入或更改以上变量时，执行 `docker rm deepseek-harness`，再运行[启动容器并指定挂载路径](#3-启动容器并指定挂载路径)中的 `docker run` 读取 `.env`。

#### 5. 上传插件

在 Mac 终端打开 Web 页面并定位解压出来的插件 `.tgz`。

```bash
open http://127.0.0.1:3080/
open -R "$DSH_OFFLINE_DIR/${DSH_OFFLINE_TAR%.offline.tar.gz}.tgz"
```

在网页进入「更多 → 插件」，打开「添加插件」旁的下拉菜单，选择「上传插件构建包」。选中上面定位的 `.tgz`，安装完成后在插件列表确认目标版本。

</details>
