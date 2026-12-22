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
# 已有 SSH 执行机时跳过
docker run -d --name debian-0.2.3-alpha.3 --restart unless-stopped --user 0:0 \
  -v debian-home:/home -v debian-root:/root -v debian-etc:/etc \
  --mount "type=bind,src=$HOME/docker-data/deepseek-harness/volumes/conf/ssh-root.pub,dst=/run/ssh-login/root,readonly" \
  --mount "type=bind,src=$HOME/docker-data/deepseek-harness/volumes/conf/ssh-member.pub,dst=/run/ssh-login/member,readonly" \
  debian:0.2.3-alpha.3
```

#### 配置执行环境

```bash
# 使用上面的 Debian 容器时，获取地址和主机指纹填入 .env
docker inspect -f 'DSH_SSH_HOST={{.NetworkSettings.Networks.bridge.IPAddress}}' debian-0.2.3-alpha.3
docker exec debian-0.2.3-alpha.3 ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256 \
  | awk '{print "DSH_SSH_HOST_KEY_SHA256=" $2}'
```

### 2. DSH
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
> 在实际挂载目录中，用同一批新文件替换 package.json 和整个 node_modules/，保留 conf/
