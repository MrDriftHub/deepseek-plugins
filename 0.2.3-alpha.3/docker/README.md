# Docker 部署

## 一、构建
```bash
# 在仓库根目录执行
cd 0.2.3-alpha.3

# 构建镜像和挂载文件
# x86-64 部署时将 linux/arm64 换成 linux/amd64
# 已有 SSH 执行机时跳过 Debian 镜像
docker buildx build --platform linux/arm64 --load -t debian:0.2.3-alpha.3 docker/debian

# 构建 Web 镜像
docker buildx build --platform linux/arm64 -f docker/dsh/Dockerfile \
  --target dsh --load -t deepseek-harness:0.2.3-alpha.3 .

docker buildx build --platform linux/arm64 -f docker/dsh/Dockerfile \
  --target volumes-init \
  --output "type=local,dest=$HOME/docker-data/deepseek-harness/volumes" .
```

## 二、部署

### 1. Debian

```bash
# 仅首次启用 SSH 且没有密钥时执行
ssh-keygen -t ed25519 -N '' -f "$HOME/docker-data/deepseek-harness/volumes/conf/ssh-root"
ssh-keygen -t ed25519 -N '' -f "$HOME/docker-data/deepseek-harness/volumes/conf/ssh-member"
```

```bash
# 已有 SSH 执行机时跳过。旧版 Debian 先按第三节迁移
# /home 和 /root 保存工作文件，/var/lib/dsh 保存账号映射、主机密钥和授权信息
# 重建时复用三个卷，同一组卷只运行一个 Debian 实例
docker run -d --name debian-0.2.3-alpha.3 --restart unless-stopped --user 0:0 \
  -v debian-home:/home -v debian-root:/root -v debian-state:/var/lib/dsh \
  --mount "type=bind,src=$HOME/docker-data/deepseek-harness/volumes/conf/ssh-root.pub,dst=/run/ssh-login/root,readonly" \
  --mount "type=bind,src=$HOME/docker-data/deepseek-harness/volumes/conf/ssh-member.pub,dst=/run/ssh-login/member,readonly" \
  debian:0.2.3-alpha.3
```

#### 配置执行环境
```bash
# 使用上面的 Debian 容器时，获取地址和主机指纹填入 .env
docker inspect -f 'DSH_SSH_HOST={{.NetworkSettings.Networks.bridge.IPAddress}}' debian-0.2.3-alpha.3
docker exec debian-0.2.3-alpha.3 ssh-keygen -lf /var/lib/dsh/ssh/ssh_host_ed25519_key.pub -E sha256 \
  | awk '{print "DSH_SSH_HOST_KEY_SHA256=" $2}'
```

### 2. DSH

下面的 HTTP 启动命令通过容器的默认 IPv4 路由选择监听地址。离线部署无需访问公网，但 Web 容器仍需连通 PostgreSQL 和 SSH。若使用没有默认路由的 Docker 内部网络，请在 [配置模板](dsh/.env.example) 对应的 `conf/.env` 中设置 HTTPS 入口 `DSH_WEB_AUTHORITY`（浏览器访问的 IPv4 和端口）和对应的 `DSH_WEB_ALLOWED_ORIGINS`，将证书和私钥放在 `conf/tls.crt` 与 `conf/tls.key`，并将外部端口映射到容器的 `8443`。

```bash
# 启动服务
docker run -d --name deepseek-harness --restart unless-stopped \
  --user 1000:1000 --security-opt no-new-privileges --log-driver local \
  -p 127.0.0.1:3080:3080 \
  --mount "type=bind,src=$HOME/docker-data/deepseek-harness/volumes/conf,dst=/run/dsh-config,readonly" \
  --mount "type=bind,src=$HOME/docker-data/deepseek-harness/volumes/package.json,dst=/var/lib/dsh/profiles/web/package.json,readonly" \
  --mount "type=bind,src=$HOME/docker-data/deepseek-harness/volumes/node_modules,dst=/var/lib/dsh/profiles/web/node_modules,readonly" \
  deepseek-harness:0.2.3-alpha.3
```

## 三、更新

```bash
docker stop deepseek-harness
# 成对替换 package.json 和 node_modules/，保留 conf/
docker start deepseek-harness
```

### 旧版 Debian 首次迁移

```bash
# 仅适用于原来挂载 debian-etc 的站点，按实际卷名替换。先构建新版 Debian，准备新版工作区 SSH 插件
docker stop deepseek-harness
docker stop debian-0.2.3-alpha.3

# 旧卷只读，新 debian-state 必须为空。原来单独挂载的 /etc/ssh 和 /etc/dsh 也要分别只读挂到 /old-etc/ssh 和 /old-etc/dsh
docker run --rm --network none --user 0:0 \
  -v debian-etc:/old-etc:ro -v debian-home:/home:ro -v debian-state:/var/lib/dsh \
  --entrypoint /usr/local/sbin/dsh-import-accounts debian:0.2.3-alpha.3 && \
  docker update --restart=no debian-0.2.3-alpha.3 && \
  docker rename debian-0.2.3-alpha.3 debian-before-state
```

```bash
# 仅导入成功后执行。沿用原 /home、/root 和登录公钥
docker run -d --name debian-0.2.3-alpha.3 --restart unless-stopped --user 0:0 \
  -v debian-home:/home -v debian-root:/root -v debian-state:/var/lib/dsh \
  --mount "type=bind,src=$HOME/docker-data/deepseek-harness/volumes/conf/ssh-root.pub,dst=/run/ssh-login/root,readonly" \
  --mount "type=bind,src=$HOME/docker-data/deepseek-harness/volumes/conf/ssh-member.pub,dst=/run/ssh-login/member,readonly" \
  debian:0.2.3-alpha.3

# 按第二节核对地址和原主机指纹，确认工作区 SSH 插件已更新
docker exec debian-0.2.3-alpha.3 ssh-keygen -lf /var/lib/dsh/ssh/ssh_host_ed25519_key.pub -E sha256
```

```bash
docker start deepseek-harness
```
