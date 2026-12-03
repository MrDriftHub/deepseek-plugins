# DeepSeek Harness 0.2.3-alpha.3

本目录包含与 Alpha.3 对齐的自研插件、11 个基础归档、6 个可选归档和 Docker 构建文件。PostgreSQL Web 部署从 [七个预装包](tgz/base/README.md) 开始。插件开发与单包构建见 [插件说明](plugins/README.md)。

## 构建镜像

从本版本目录执行。Dockerfile 使用固定的 `node:24-bookworm-slim`，从私有源码镜像仓拉取官方标签 `dsh-v0.2.3-alpha.3`，校验完整提交 `841f76d3c51966375ebed9b25512ebce4ac02079` 后构建。BuildKit 从构建密钥读取有访问权的 GitHub 令牌。 [官方发行](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.3)

```bash
export DSH_GITHUB_TOKEN="$(gh auth token --hostname github.com)"
docker buildx build --builder "$(docker context show)" \
  --secret id=GIT_AUTH_TOKEN.github.com,env=DSH_GITHUB_TOKEN \
  --tag deepseek-harness:0.2.3-alpha.3 \
  --output "type=docker,dest=${TMPDIR:-/tmp}/deepseek-harness-alpha3.tar" \
  ./docker
unset DSH_GITHUB_TOKEN
```

如默认下载源超时，在同一命令加入 `--build-arg APT_MIRROR=http://mirrors.ustc.edu.cn --build-arg NPM_REGISTRY=https://registry.npmmirror.com`。源码安装使用官方冻结锁文件，运行镜像的 `/opt/dsh/source-packages.json` 记录已核验的生产包来源。归档在正式切换时用 `docker load --input` 导入。

## 准备 Web Profile

新部署使用独立的数据目录及 PostgreSQL schema。用 [部署变量模板](docker/.env.example) 配置管理员、PostgreSQL 和现有 Debian SSH。保留原 SSH 主机密钥与 `known_hosts`，并核对 helper 的 SHA-256。SSH 主机上的管理员工作区、授权目录和主机密钥目录使用 Linux 命名卷。

将 [七个预装包](tgz/base/README.md) 放进部署目录的 `plugins/`。Web Profile 的 `package.json` 位于 `data/profiles/web/`，其 `dependencies` 引用 `file:./bundles/归档文件名.tgz`，`dsh.profile.bundles` 依次登记 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app` 和这些插件的正式包名。用目标镜像中的 `dsh plugin --profile web install --no-frozen-lockfile --ignore-scripts` 安装 Profile 依赖。

## 启动和验收

完成正式切换前的协调后，以 `deepseek-harness` 为容器名启动 `deepseek-harness:0.2.3-alpha.3`。中央 Web 的端口映射为 `127.0.0.1:3080:3080`。部署目录的 `.env` 通过 `--env-file` 传入，`data/` 挂到 `/var/lib/dsh`，`plugins/` 只读挂到 `/var/lib/dsh/profiles/web/bundles`，`ssh/` 只读挂到 `/home/node/.ssh`。容器用户为 UID 1000。

先用 `docker exec deepseek-harness dsh --version` 核对版本，再分别以管理员和普通账号登录 Web。让智能体在各自工作区写入唯一的测试文件，从网页打开并核对内容，删除后重新读取确认文件已移除。普通账号还要验证无法进入管理员工作区。
