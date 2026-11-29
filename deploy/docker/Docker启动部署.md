# Docker 启动部署

镜像 `dsh-server:0.2.2-rc.3` 包含官方 DSH 和 Web 资源。部署者提供企业插件归档、Web Profile、环境变量和 SSH 凭据。容器运行中央服务，经 SSH 连接独立 Debian 执行机。

## 准备部署目录

在独立的部署目录里准备以下内容。环境变量使用 [共用示例](../.env.example)，复制为该目录下的 `.env` 后填写实值。

| 宿主机路径 | 内容 |
| --- | --- |
| `./.env` | 管理员、HTTPS 访问地址、PostgreSQL 和 SSH 执行配置 |
| `./data/profiles/web/package.json` | 官方 Web Profile 清单 |
| `./data/profiles/web/cordis.patch.yml` | 可选的 Profile 覆盖配置。空配置写作 `[]` |
| `./plugins/` | 所选企业 Bundle 的版本化 `.tgz` |
| `./ssh/` | OpenSSH 的 `config`、已核验的 `known_hosts` 和专用私钥 |

`./data` 整体挂载到 `/var/lib/dsh`，保留 Profile、安装状态和插件管理数据。容器用 UID 1000 运行，须能写入 `./data`，并能读取只读挂载的插件归档和 SSH 配置。Linux 部署时让 `./data` 和 `./ssh` 归 UID 1000 所有，目录权限设为 `0700`，私钥和 `.env` 文件的权限设为 `0600`。数据库和附件在选定的中央存储中，项目文件由执行机保存。

Docker Desktop 上也以容器内看到的属主和权限为准。如果宿主机绑定挂载无法提供正确的 SSH 权限，可以把 SSH 配置和私钥放到 Docker 卷中，设置 UID 1000 的属主和上述权限，再只读挂载到 `/home/node/.ssh`。

## 配置 Web Profile

从 [基础插件归档](../../plugins/tgz/base) 复制下面六个包到 `./plugins/`，把示例保存为 `./data/profiles/web/package.json`。这是 PostgreSQL 持久化与附件存储的配置。两项后端均设为 `postgres`，分别填写容器可连接的 PostgreSQL 连接串。

```json
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {
    "dsh-plugin-fs-postgres": "file:./bundles/dsh-plugin-fs-postgres-0.2.2-rc.3-0.0.30.tgz",
    "dsh-plugin-persistence-postgres": "file:./bundles/dsh-plugin-persistence-postgres-0.2.2-rc.3-0.0.28.tgz",
    "dsh-plugin-ui-model": "file:./bundles/dsh-plugin-ui-model-0.2.2-rc.3-0.0.37.tgz",
    "dsh-plugin-user-auth": "file:./bundles/dsh-plugin-user-auth-0.2.2-rc.3-0.0.67.tgz",
    "dsh-plugin-user-environment": "file:./bundles/dsh-plugin-user-environment-0.2.2-rc.3-0.0.44.tgz",
    "dsh-plugin-ui-plugin-manager": "file:./bundles/dsh-plugin-ui-plugin-manager-0.2.2-rc.3-0.0.21.tgz"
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
        "dsh-plugin-ui-plugin-manager"
      ]
    }
  }
}
```

`file:./bundles/` 相对于 Profile 目录解析。容器把宿主机 `./plugins/` 只读挂载到对应位置。每次启动会先执行官方 `dsh plugin --profile web install --no-frozen-lockfile`，再核对所选 Bundle。首次安装缺少传递依赖时，容器还须能访问 npm 仓库。归档无法读取、安装失败或所选 Bundle 不兼容时，查看容器日志修正配置再启动。

首次启动会在 Profile 生成 pnpm 的构建脚本规则，已有的 `pnpm-workspace.yaml` 优先。新增插件需要运行其他依赖的构建脚本时，在该文件的 `allowBuilds` 中明确批准或禁用对应依赖。

例如启用技能商店与个人技能管理时，把 [技能插件归档](../../plugins/tgz) 中的 `dsh-plugin-ui-skills-0.2.2-rc.3-0.0.29.tgz` 放入同一目录。在 `dependencies` 增加 `"dsh-plugin-ui-skills": "file:./bundles/dsh-plugin-ui-skills-0.2.2-rc.3-0.0.29.tgz"`，再把 `dsh-plugin-ui-skills` 加入 `dsh.profile.bundles`。

## 配置 HTTPS 入口和 SSH

将 `DSH_AUTH_PUBLIC_ORIGIN` 设为浏览器访问的完整 HTTPS origin，例如 `https://dsh.example.com`。容器按此配置公开地址和受信任的域名。把站点经 HTTPS 反向代理到宿主机 `http://127.0.0.1:3080`，转发站点的 HTTP 路径和 WebSocket 请求，保留原始 `Host`，并传递 HTTPS 协议信息。访问时使用配置好的 HTTPS 地址。

在 `.env` 中填写 `DSH_EXECUTION_MEMBER_HOST` 和 `DSH_EXECUTION_ADMINISTRATOR_HOST`。例如在 `./ssh/config` 中设置与它们同名的别名。

```sshconfig
Host dsh-local-execution
  HostName execution.example.com
  Port 22
  IdentityFile /home/node/.ssh/id_ed25519_member

Host dsh-local-maintenance
  HostName execution.example.com
  Port 22
  IdentityFile /home/node/.ssh/id_ed25519_maintenance

Host dsh-local-execution dsh-local-maintenance
  BatchMode yes
  IdentitiesOnly yes
  StrictHostKeyChecking yes
  UserKnownHostsFile /home/node/.ssh/known_hosts
```

`known_hosts` 使用经运维核验的执行机主机密钥。SSH 用户由当前认证身份决定，别名中省略 `User`。部署管理员连接 Debian `root`，默认工作区是 `/root/default`。普通用户连接各自受管的非 root 身份，目录是 `/home/{登录名}/default`。在 `.env` 设置 Debian 上的官方 helper 路径及其 SHA-256 摘要，摘要填写 64 个小写十六进制字符。脚本形式的 helper 还需要 Debian 的 Node.js 路径。启用首登建号时，在执行机准备受管公钥文件和 `sshd` 使用的按账号授权目录。[用户环境插件说明](../../plugins/packages/user-environment/README.md#中央-agent-的-ssh-执行作用域)

## 启动容器

在部署目录导入发行镜像。已有对应标签的镜像可直接启动。

```sh
docker load --input dsh-server-0.2.2-rc.3.tar
```

确认宿主机 3080 端口空闲。容器接入一个 IPv4 桥接网络，绑定自身的实际 IPv4 地址。宿主机只在环回地址发布 3080。按当前终端选择一条命令。

**Linux Bash 和 macOS zsh**

```sh
docker run -d --name dsh-server --network bridge --init \
  --restart unless-stopped --stop-timeout 90 --cap-drop ALL --security-opt no-new-privileges \
  --publish 127.0.0.1:3080:3080 --env-file .env \
  --mount "type=bind,source=$PWD/data,target=/var/lib/dsh" \
  --mount "type=bind,source=$PWD/plugins,target=/var/lib/dsh/profiles/web/bundles,readonly" \
  --mount "type=bind,source=$PWD/ssh,target=/home/node/.ssh,readonly" \
  --pull never dsh-server:0.2.2-rc.3
```

**Windows PowerShell**

```powershell
docker run -d --name dsh-server --network bridge --init `
  --restart unless-stopped --stop-timeout 90 --cap-drop ALL --security-opt no-new-privileges `
  --publish 127.0.0.1:3080:3080 --env-file .env `
  --mount "type=bind,source=$(Join-Path $PWD.Path 'data'),target=/var/lib/dsh" `
  --mount "type=bind,source=$(Join-Path $PWD.Path 'plugins'),target=/var/lib/dsh/profiles/web/bundles,readonly" `
  --mount "type=bind,source=$(Join-Path $PWD.Path 'ssh'),target=/home/node/.ssh,readonly" `
  --pull never dsh-server:0.2.2-rc.3
```

**Windows CMD**

```cmd
docker run -d --name dsh-server --network bridge --init ^
  --restart unless-stopped --stop-timeout 90 --cap-drop ALL --security-opt no-new-privileges ^
  --publish 127.0.0.1:3080:3080 --env-file .env ^
  --mount "type=bind,source=%CD%\data,target=/var/lib/dsh" ^
  --mount "type=bind,source=%CD%\plugins,target=/var/lib/dsh/profiles/web/bundles,readonly" ^
  --mount "type=bind,source=%CD%\ssh,target=/home/node/.ssh,readonly" ^
  --pull never dsh-server:0.2.2-rc.3
```

```sh
docker logs --tail 80 dsh-server
```

看到 HTTPS 就绪地址后用管理员登录，在「更多 → 插件」核对实际运行版本。分别用部署管理员和普通账号打开会话终端，执行 `id -u` 和 `pwd` 核对身份和目录。检查会话和附件写入、服务重启后回读，以及已选可选插件的实际入口。

## 启停和更新

```sh
docker stop dsh-server
docker start dsh-server
```

更新插件时，先停容器，把新版本归档放入 `./plugins/`，在 Profile 的 `dependencies` 改写对应归档名并保留既定 Bundle 顺序。移除可选插件时，从 `dependencies` 和 `dsh.profile.bundles` 删除该包。启动原容器后，核对日志和插件实际版本。修改镜像、环境变量、端口或挂载配置时，用更新后的首次启动命令重建容器，继续挂载同一份 `./data`。

## 构建和导出镜像

在仓库根目录执行。插件归档随部署配置单独交付。

```sh
docker build -t dsh-server:0.2.2-rc.3 ./deploy/docker
docker save --output dsh-server-0.2.2-rc.3.tar dsh-server:0.2.2-rc.3
```
