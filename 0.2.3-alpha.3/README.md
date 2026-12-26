# DeepSeek Harness 0.2.3-alpha.3

## 1. 拉取源码

```bash
git clone https://github.com/MrDriftHub/deepseek-plugins.git
cd deepseek-plugins/0.2.3-alpha.3
```

## 2. 构建镜像

```bash
# 按本机架构构建 Debian 执行机和 Web 镜像
docker buildx build --load -t debian:0.2.3-alpha.3 docker/debian
docker buildx build -f docker/dsh/Dockerfile --target dsh \
  --load -t deepseek-harness:0.2.3-alpha.3 .

# 首次部署时导出到新目录，后续命令在同一终端执行
volumes="$HOME/docker-data/deepseek-harness/volumes"
test ! -e "$volumes" && docker buildx build -f docker/dsh/Dockerfile \
  --target volumes-init --output "type=local,dest=$volumes" .
```

## 3. 启动容器

```bash
# 首次部署时生成管理员和成员的 SSH 密钥，已有密钥则跳过
ssh-keygen -t ed25519 -N '' -f "$volumes/conf/ssh-root"
ssh-keygen -t ed25519 -N '' -f "$volumes/conf/ssh-member"

# 首次启动 Debian，重建时复用这三个卷。旧版 /etc 卷先按 docker/README.md 迁移
docker run -d --name debian-0.2.3-alpha.3 --restart unless-stopped --user 0:0 \
  -v debian-home:/home -v debian-root:/root -v debian-state:/var/lib/dsh \
  --mount "type=bind,src=$volumes/conf/ssh-root.pub,dst=/run/ssh-login/root,readonly" \
  --mount "type=bind,src=$volumes/conf/ssh-member.pub,dst=/run/ssh-login/member,readonly" \
  debian:0.2.3-alpha.3
```

```bash
# Debian 启动后，查询 SSH 地址和主机指纹
docker inspect -f 'DSH_SSH_HOST={{.NetworkSettings.Networks.bridge.IPAddress}}' debian-0.2.3-alpha.3
docker exec debian-0.2.3-alpha.3 ssh-keygen -lf /var/lib/dsh/ssh/ssh_host_ed25519_key.pub -E sha256 \
  | awk '{print "DSH_SSH_HOST_KEY_SHA256=" $2}'

# 填入上面两项、管理员账号和密码、PostgreSQL 连接串
# 新站点用 uuidgen | tr A-F a-f 生成小写管理员 UUID，分别用 openssl rand -hex 32 生成三把密钥
vi "$volumes/conf/.env"
```

```bash
# 启动 Web，浏览器访问 http://127.0.0.1:3080
docker run -d --name deepseek-harness --restart unless-stopped \
  --user 1000:1000 --security-opt no-new-privileges --log-driver local \
  -p 127.0.0.1:3080:3080 \
  --mount "type=bind,src=$volumes/conf,dst=/run/dsh-config,readonly" \
  --mount "type=bind,src=$volumes/package.json,dst=/var/lib/dsh/profiles/web/package.json,readonly" \
  --mount "type=bind,src=$volumes/node_modules,dst=/var/lib/dsh/profiles/web/node_modules,readonly" \
  deepseek-harness:0.2.3-alpha.3
```
