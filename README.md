# DeepSeek Harness 插件与 Docker 部署

一套面向多账号使用的 DeepSeek Harness Web 插件与部署脚本。成员登录后可在自己的 SSH 工作区读写文件、运行命令，也可以安装技能并管理个人会话。管理员可统一配置模型、管理账号和上传插件包。

[界面预览](#界面预览) · [部署](#运行) · [首次登录与模型配置](#首次登录与模型配置) · [插件一览](#插件一览)

## 界面预览

工作区首页集中显示会话和工具入口。管理员可以在插件页面上传 `.tgz` 构建包。

<p>
  <img src="static/首页.png" width="49%" alt="工作区首页与侧栏入口" />
  <img src="static/上传插件.png" width="49%" alt="插件管理页中的构建包上传窗口" />
</p>

<details>
<summary>查看更多界面：登录、用户、技能和数据管理</summary>

<p>
  <img src="static/登录.png" width="49%" alt="账户登录页面" />
  <img src="static/用户管理.png" width="49%" alt="管理员查看用户角色、审核和使用状态" />
</p>
<p>
  <img src="static/技能商店.png" width="49%" alt="在技能商店浏览和安装技能" />
  <img src="static/技能管理.png" width="49%" alt="在技能管理页查看和启停已安装技能" />
</p>
<p>
  <img src="static/数据管理.png" width="49%" alt="在数据管理页恢复或删除已归档会话" />
</p>

</details>

## 版本

[`0.2.3-alpha.3`](0.2.3-alpha.3/README.md) · [`0.2.2-rc.5`](0.2.2-rc.5/README.md) · [`0.2.2-rc.3`](0.2.2-rc.3/README.md)

Docker 镜像在本机用对应版本的官方源码构建。Harness 仍处于开发者预览阶段，部署时请配套使用同一版本的 Dockerfile、插件和 Web Profile。[官方文档](https://deepseek-harness.github.io/deepseek-harness/) · [源码镜像](https://github.com/MrDriftHub/deepseek-harness) · [上游安全说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.3/SAFETY.zh.md)

## 运行

准备 Docker（含 Buildx）、一个容器可访问的 PostgreSQL 实例和 GitHub CLI，先运行 `gh auth login`。Windows 使用 Docker Desktop 的 **Linux containers** 模式、PowerShell 5.1+ 和 `tar.exe`。macOS / Linux 需要 Bash、curl、jq 和 tar。

如果 PostgreSQL 也运行在同一台 Docker Desktop 上，使用 `host.docker.internal` 和 PostgreSQL 已发布的宿主机端口。数据库查询插件的连接在页面中单独配置。[数据库连接说明](0.2.3-alpha.3/plugins/packages/tool_databases/README.md#连接本机-postgresql)

### 1. 下载部署文件

以下命令会将三对脚本、Dockerfile 和 `.env.example` 下载到 `./dsh-deploy`。部署其他版本时修改版本号，升级时将下载路径改为原脚本目录。

<details>
<summary>Windows · PowerShell 下载命令</summary>

```powershell
$version = '0.2.3-alpha.3'
$repo = 'repos/MrDriftHub/deepseek-plugins'
$dir = New-Item -ItemType Directory -Force -Path './dsh-deploy'
Set-Location $dir.FullName
$rev = gh api "$repo/commits/main" --jq .sha
if ($LASTEXITCODE -ne 0) { throw '读取 GitHub 仓库失败' }

$files = 'install.ps1','install.sh','prepare-ssh.ps1','prepare-ssh.sh','start.ps1','start.sh','Dockerfile','.env.example'
foreach ($file in $files) {
    $data = gh api "$repo/contents/$version/docker/${file}?ref=$rev" --jq .content
    if ($LASTEXITCODE -ne 0) { throw "下载 $file 失败" }
    [IO.File]::WriteAllBytes((Join-Path $dir.FullName $file), [Convert]::FromBase64String(($data -join '')))
}
```

</details>

<details>
<summary>macOS / Linux · Shell 下载命令</summary>

```bash
version=0.2.3-alpha.3
repo=repos/MrDriftHub/deepseek-plugins
mkdir -p ./dsh-deploy && cd ./dsh-deploy && (
  set -e
  rev=$(gh api "$repo/commits/main" --jq .sha)
  for file in install.sh install.ps1 prepare-ssh.sh prepare-ssh.ps1 start.sh start.ps1 Dockerfile .env.example; do
    gh api -H 'Accept: application/vnd.github.raw+json' \
      "$repo/contents/$version/docker/$file?ref=$rev" > "$file.download"
    mv "$file.download" "$file"
  done
)
```

</details>

### 构建与启动

2. **构建镜像**。Windows 执行 `./install.ps1`，macOS / Linux 执行 `bash ./install.sh`。首次构建直接载入本地镜像，升级时留到启动步骤切换。PowerShell 如提示禁止执行脚本，可先运行 `Set-ExecutionPolicy -Scope Process RemoteSigned`。
3. **准备 SSH**。Windows 执行 `./prepare-ssh.ps1`，macOS / Linux 执行 `bash ./prepare-ssh.sh`。脚本准备执行容器、密钥和对应版本的 helper，完成后复制输出的 `DSH_EXECUTION_*` 配置。
4. **配置 `.env`**。首次部署将 `.env.example` 复制为挂载根目录中的 `.env`，填写管理员密码、固定 UUID、数据库连接和上一步输出的 SSH 配置。UUID 可用 `[guid]::NewGuid()` 或 `uuidgen` 生成，升级时沿用原 `.env`。
5. **启动**。Windows 执行 `./start.ps1`，macOS / Linux 执行 `bash ./start.sh`。脚本检查 `.env`、安装 17 个插件并启动服务。[打开 Web 界面](http://127.0.0.1:3080)

`prepare-ssh` 和 `start` 默认挂载当前目录，使用其中的 `.env`、`ssh/`、`plugins/` 和 `data/`。自定义目录时，给两个脚本传入同一个路径，例如 `'D:\DSH Data'` 或 `"/srv/dsh data"`，并把 `.env` 放在该目录。

### 首次登录与模型配置

1. 使用部署管理员账号登录。用户名默认是 `root`，可通过 `DSH_AUTH_BOOTSTRAP_USERNAME` 修改。密码填写在 `DSH_AUTH_BOOTSTRAP_PASSWORD`，固定 UUID 填写在 `DSH_AUTH_DEPLOYMENT_ADMIN_ID`。
2. 首次对话前，管理员需在左下角的 **设置 → 模型** 填写 DeepSeek 官方供应商的 API 密钥，或通过 **添加供应商** 配置其他服务，然后点击 **保存**。
3. 保存并验证成功后，在对话输入区选择模型即可开始使用。[模型管理说明](0.2.3-alpha.3/plugins/packages/ui-model/README.md)

## 插件一览

三个版本均默认安装 17 个插件，知识库插件可按需安装。请使用对应版本的 [Alpha.3](0.2.3-alpha.3/README.md)、[RC.5](0.2.2-rc.5/README.md) 或 [RC.3](0.2.2-rc.3/README.md) 部署说明配置原件存储。会话和文件存储后端分别在 `.env` 中选择。RC.3 的提示词优化包名为 `dsh-plugin-prompt-enhancer`。[Web Profile 清单](0.2.3-alpha.3/docker/profile/package.json)

| 插件名称 | 中文 | 说明 |
| --- | --- | --- |
| `dsh-plugin-user-auth` | 用户认证 | 注册、登录、会话鉴权和角色权限管理。 |
| `dsh-plugin-user-environment` | 用户环境 | 按账号隔离会话和工作区，通过 SSH 读写文件、执行命令。 |
| `dsh-plugin-persistence-postgres` | PostgreSQL 持久化 | 保存会话和应用状态。 |
| `dsh-plugin-persistence-mongodb` | MongoDB 持久化 | 保存会话事件和应用数据。 |
| `dsh-plugin-fs-postgres` | PostgreSQL 文件存储 | 保存文件和聊天附件。 |
| `dsh-plugin-fs-mongodb` | MongoDB 文件存储 | 通过 GridFS 保存文件和聊天附件。 |
| `dsh-plugin-fs-s3` | S3 文件存储 | 把文件和聊天附件存入 S3 兼容对象存储。 |
| `dsh-plugin-ui-model` | 模型管理 | 管理员统一配置模型供应商和 API 凭据。 |
| `dsh-plugin-ui-plugin-manager` | 插件管理 | 安装、更新和配置插件，控制组件启停。 |
| `dsh-plugin-ui-brand` | 品牌主题 | 自定义侧栏和对话首页。Alpha.3 的 [YuJun 主题](0.2.3-alpha.3/plugins/packages/ui-brand/README.md)还提供登录页山水背景和工作台明暗配色。 |
| `dsh-plugin-ui-chat` | 普通对话（Alpha.3 可选） | [新建对话](0.2.3-alpha.3/plugins/packages/ui-chat/README.md)时无需选择工作区，临时文件按账号、日期和会话隔离。 |
| `dsh-plugin-ui-data-management` | 数据管理 | 归档和恢复个人会话，配置允许时可永久删除。 |
| `dsh-plugin-ui-rag` | 知识库（可选） | 导入、检索和预览公共或私有文档。Alpha.3 的会话面板会合并检索和读取的文件，点击文件名可在右侧预览原文。 |
| `dsh-plugin-ui-rag-eval` | 知识库测评（可选） | 从侧栏打开独立页面，按账号维护题集，支持选文档批量生成问题，选择一个、多个或全部已启用库，对比期望原文与检索片段，按权限监测检索、索引及读取。 |
| `dsh-plugin-ui-skills` | 技能管理 | 浏览、发布和安装技能，按账号加载。 |
| `dsh-plugin-ui-trajectory` | 轨迹跟踪 | 搜索会话事件，查看工具运行结果和耗时。 |
| `dsh-plugin-harness-patches` | Harness 补丁 | 提供浏览器和样式兼容处理，在 HTML 预览中显示相对路径图片。 |
| `dsh-plugin-tool_databases` | 数据库工具 | 管理 PostgreSQL 连接、浏览表和字段、执行 SQL 查询和生成交互图表。 |
| `dsh-plugin-chart-image` | 图表图片 | 将数据渲染为 PNG 或 SVG，保存到会话工作区。 |
| `dsh-plugin-utils_prompt-enhancer` | 提示词优化 | 在输入框提供提示词建议和草稿改写。 |

## 开发与贡献

项目处于开发阶段，尚未部署到生产环境。数据结构变更直接更新当前实现和空库初始化逻辑。旧开发数据迁移按[一次性任务](AGENTS.md#开发阶段的数据处理)处理。

每个版本目录内，`plugins/packages/` 存放源码，`docker/` 存放构建和部署配置，`tgz/base/` 与 `tgz/` 分别存放基础和可选插件归档。开发时按[项目约定](AGENTS.md)在目标版本上验证改动。

各版本的插件说明包含依赖要求、构建及打包命令。[Alpha.3](0.2.3-alpha.3/plugins/README.md) · [RC.5](0.2.2-rc.5/plugins/README.md) · [RC.3](0.2.2-rc.3/plugins/README.md)

开发界面插件时，由页面所属插件公开可选的外观槽位并提供默认显示。主题按槽位独立接入和撤销，缺少某个业务插件时不影响其余外观。具体实现与验收见 [Alpha.3 主题槽位规范](0.2.3-alpha.3/plugins/README.md#主题槽位规范)。

## 引用

引用 DeepSeek Harness 框架时，使用上游提供的 BibTeX。[官方引用](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.3/README.zh.md#引用)

## 许可证

插件工作区的 MIT 许可证位于各版本目录。具体插件的许可和来源以包内声明为准。`tool_databases` 的包清单标记为 `UNLICENSED`。[Alpha.3](0.2.3-alpha.3/plugins/LICENSE) · [RC.5](0.2.2-rc.5/plugins/LICENSE) · [RC.3](0.2.2-rc.3/plugins/LICENSE) · [数据库工具来源说明](0.2.3-alpha.3/plugins/packages/tool_databases/LICENSE)

DeepSeek Harness 及其第三方依赖的许可见上游对应版本的说明。[Harness 许可证](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.3/LICENSE) · [第三方许可](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.3/THIRD_PARTY_NOTICES.md)
