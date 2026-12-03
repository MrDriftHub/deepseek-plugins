# DeepSeek Harness 部署与插件

在本机用 Docker 构建并运行 DeepSeek Harness。以下以 `0.2.3-alpha.3` 为例。部署其他版本时，修改下载命令里的版本号即可。

| 版本 | 部署 | 开发 |
| --- | --- | --- |
| `0.2.3-alpha.3` | [部署](0.2.3-alpha.3/README.md#部署) | [开发](0.2.3-alpha.3/README.md#开发) |
| `0.2.2-rc.5` | [部署](0.2.2-rc.5/README.md#部署) | [开发](0.2.2-rc.5/README.md#开发) |
| `0.2.2-rc.3` | [部署](0.2.2-rc.3/README.md#部署) | [开发](0.2.2-rc.3/README.md#开发) |

## 1. 下载部署文件

先启动 Docker（含 Buildx）。Windows 的 Docker Desktop 请选择 **Linux containers**。安装 GitHub CLI，用 `gh auth login` 登录有权读取 `MrDriftHub/deepseek-harness` 和 `MrDriftHub/deepseek-plugins` 的账号。Windows 使用 PowerShell 5.1 或更高版本和系统自带的 `tar.exe`。macOS / Linux 需要 Bash、curl、jq 和 tar。

选择你的系统，运行下面一组命令。两个系统都会下载三对脚本、Dockerfile 和 `.env.example`。示例创建 `dsh-deploy` 目录。更新已有部署时，将示例中的 `./dsh-deploy` 改为原目录。

**Windows · PowerShell**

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

**macOS / Linux · Shell**

```bash
version=0.2.3-alpha.3
repo=repos/MrDriftHub/deepseek-plugins
mkdir -p ./dsh-deploy && cd ./dsh-deploy
(
  set -e
  rev=$(gh api "$repo/commits/main" --jq .sha)
  for file in install.sh install.ps1 prepare-ssh.sh prepare-ssh.ps1 start.sh start.ps1 Dockerfile .env.example; do
    gh api -H 'Accept: application/vnd.github.raw+json' \
      "$repo/contents/$version/docker/$file?ref=$rev" > "$file.download"
    mv "$file.download" "$file"
  done
)
```

## 2. 构建本地镜像

| Windows PowerShell | macOS / Linux |
| --- | --- |
| `./install.ps1` | `bash ./install.sh` |

如果 Windows 提示当前会话禁止运行脚本，可先运行 `Set-ExecutionPolicy -Scope Process RemoteSigned`。

脚本使用同目录的 Dockerfile，从私有源码仓拉取该版本的官方提交，在本机构建 `deepseek-harness:<版本>`。首次安装直接载入镜像；已有部署时先保存候选镜像，等到启动步骤再切换。

## 3. 准备 SSH

| Windows PowerShell | macOS / Linux |
| --- | --- |
| `./prepare-ssh.ps1` | `bash ./prepare-ssh.sh` |

脚本准备或复用本机的 SSH 执行容器、密钥、已核验的主机公钥和对应版本的 helper。完成后复制终端输出的 `DSH_EXECUTION_*` 配置，下一步填入 `.env`。

## 4. 配置 .env

在挂载根目录创建 `.env`。已有部署沿用原文件。

| Windows PowerShell | macOS / Linux |
| --- | --- |
| `if (!(Test-Path .env)) { Copy-Item .env.example .env }` | `(umask 077; test -f .env || cp .env.example .env)` |

打开 `.env`，填写部署管理员账号、密码、固定 UUID 和数据库连接，再用上一步的 SSH 配置替换对应项。默认使用 PostgreSQL，需要提供容器可访问的数据库地址。管理员 UUID 首次可用 PowerShell 的 `[guid]::NewGuid()` 或 Shell 的 `uuidgen` 生成，升级时沿用原值。

## 5. 启动

| Windows PowerShell | macOS / Linux |
| --- | --- |
| `./start.ps1` | `bash ./start.sh` |

默认把当前终端目录作为挂载根，使用其中的 `.env`、`ssh/`、`plugins/` 和 `data/`。如需指定其他根目录，在 **准备 SSH** 和 **启动** 时传入同一路径，并把 `.env` 放在那里。下面以独立挂载目录为例。

```powershell
./prepare-ssh.ps1 'D:\DSH Data'
./start.ps1 'D:\DSH Data'
```

```bash
bash ./prepare-ssh.sh "/srv/dsh data"
bash ./start.sh "/srv/dsh data"
```

启动脚本检查 `.env`，安装本版本全部 17 个插件，并启动 `deepseek-harness`。终端提示就绪后打开 [http://127.0.0.1:3080](http://127.0.0.1:3080)，使用部署管理员账号登录。
