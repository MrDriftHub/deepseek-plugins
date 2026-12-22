# DeepSeek Harness 0.2.2-rc.5

## 1. 拉取源码

```bash
git clone https://github.com/MrDriftHub/deepseek-plugins.git
cd deepseek-plugins/0.2.2-rc.5/docker
```

## 2. 构建镜像

```bash
# 已登录 GitHub 或已设置 DSH_GITHUB_TOKEN 时跳过登录
gh auth login
bash install.sh
```

## 3. 启动容器

```bash
# 在独立的 Docker 环境中启动 Debian，生成 SSH 配置
bash prepare-ssh.sh

# 填写管理员信息、数据库和文件存储连接，以及上一步输出的 SSH 参数
(umask 077 && cp -n .env.example .env)
vi .env
```

```bash
# 启动 Web 需安装 jq、curl 和 tar，浏览器访问 http://127.0.0.1:3080
bash start.sh
```
