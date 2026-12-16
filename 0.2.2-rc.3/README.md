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

[知识库插件](plugins/packages/ui-rag/README.md) 按需安装。在 Web Profile 安装并启用本版本的 [ui-rag 归档](tgz/dsh-plugin-ui-rag-0.2.2-rc.3-0.1.50.tgz)。在「设置 → RAG → 数据库存储」选择存储引擎并配置业务库连接，目前支持 PostgreSQL。原件默认由本地文件服务保管。需要 SSH 文件服务时，在首次上传前按 [原件存储部署说明](docker/rag-storage/README.md) 配置并重启。

[知识库测评](plugins/packages/ui-rag-eval/README.md) 从侧栏直接打开。启用知识库后可安装同版本的 [ui-rag-eval 归档](tgz/dsh-plugin-ui-rag-eval-0.2.2-rc.3-0.1.16.tgz)，默认显示综合大屏，支持按文档生成问题，题集和报告归当前账号所有，运行时可选单库、多库或全部已启用库。

在「知识库测评」的「测评报告」之后，按账号权限显示「检索」「索引」「读取」三个运行监测页签。

## 开发

从本版本目录运行。插件源码在 `plugins/packages/`。使用 Node.js 24.9 及以上版本。构建知识库插件需使用 24.22.3 及以上的 24.x，或 26.13.1 及以上版本。使用 pnpm 11.28.5，以下以 `harness-patches` 为例。[插件开发与打包](plugins/README.md)

```bash
pnpm --dir plugins install --frozen-lockfile
pnpm --dir plugins run check:versions
pnpm --dir plugins --filter dsh-plugin-harness-patches run check
pnpm --dir plugins --filter dsh-plugin-harness-patches run pack
pnpm --dir plugins run check:packages --built harness-patches
```

`pack` 会运行插件的构建脚本，归档写入 `plugins/.cache/packages/`。验证通过后把相应归档放入 `tgz/base/` 或 `tgz/`，更新本版本 Web Profile 的文件名和插件版本。[Web Profile](docker/profile/package.json)

在 [Dockerfile](docker/Dockerfile) 中核对官方标签 `dsh-v0.2.2-rc.3` 和对应提交。修改完成后，用本版本的 `docker/install.ps1` 或 `docker/install.sh` 重新构建，并使用独立部署目录验证登录和文件读写。

## 离线更新插件

联网端和离线端使用相同的版本、容器架构和 Web Profile 依赖。按[部署步骤](#部署)准备镜像和 SSH 环境。需要转运中央镜像时，发送端用 `docker image save -o harness.tar deepseek-harness:0.2.2-rc.3` 导出，接收端用 `docker image load -i harness.tar` 导入。SSH 密钥和 `.env` 在接收端单独配置。

1. 联网端在独立的 Web Profile 中安装并验证目标插件。准备本版部署脚本、[Profile 清单](docker/profile/package.json)、清单引用的全部归档和要安装的可选包。
2. 从该部署的 `data/.pnpm-store/` 复制依赖，并用 `docker cp deepseek-harness:/home/node/.cache/pnpm/. ./pnpm-cache/` 导出安装缓存。将两份缓存和交付文件一起传至离线端，核对校验和。
3. 在离线端停服并备份已有部署。将两份缓存分别放入部署目录的 `data/.pnpm-store/` 和 `data/pnpm-cache/`，确保容器内 UID 1000 可读写。将归档放到部署目录的 `plugins/`，清单放到 `profile/package.json`。
4. 在离线端 `.env` 中设置下列变量，使用本版 `start.sh` 或 `start.ps1` 启动。在「更多 → 插件 → 上传插件构建包」安装可选包，核对实际版本。

```dotenv
PNPM_CONFIG_OFFLINE=true
PNPM_CONFIG_STORE_DIR=/var/lib/dsh/.pnpm-store
PNPM_CONFIG_CACHE_DIR=/var/lib/dsh/pnpm-cache
```
