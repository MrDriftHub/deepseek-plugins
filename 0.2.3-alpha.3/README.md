# DeepSeek Harness 0.2.3-alpha.3

## 部署

按[根 README 的 Windows 或 Shell 命令](../README.md)下载部署文件，版本号填 `0.2.3-alpha.3`。在下载目录中按下表执行。

| 步骤 | Windows PowerShell | macOS / Linux |
| --- | --- | --- |
| 1. 本机构建镜像 | `./install.ps1` | `bash ./install.sh` |
| 2. 准备 SSH | `./prepare-ssh.ps1` | `bash ./prepare-ssh.sh` |
| 3. 首次创建配置 | `if (!(Test-Path .env)) { Copy-Item .env.example .env }` | `(umask 077; test -f .env || cp .env.example .env)` |
| 4. 填好配置后启动 | `./start.ps1` | `bash ./start.sh` |

在第 3 步填写管理员账号、固定 UUID、数据库连接和第 2 步输出的 SSH 配置。默认挂载当前目录；使用其他目录时，把同一个路径传给 `prepare-ssh` 和 `start`，并将 `.env` 放在该目录。[环境变量模板](docker/.env.example)

已有部署可重新运行 `prepare-ssh`，将输出中的 `DSH_EXECUTION_NODE`、`DSH_EXECUTION_PTC_BOOTSTRAP` 和 `DSH_EXECUTION_PTC_BOOTSTRAP_SHA256` 填入 `.env`，使 `workflow` 和 PTC 模式的 `run_code` 在账号的 SSH 环境执行。自管的两个 SSH 目标需使用相同的远端 Node 路径和匹配本版本的 PTC 启动文件，工作账号只读。

启动后打开 [http://127.0.0.1:3080](http://127.0.0.1:3080)。执行 `docker exec deepseek-harness dsh --version` 应输出 `0.2.3-alpha.3`。默认安装 [Web Profile 清单](docker/profile/package.json) 中的 17 个插件，存储供应商由 `.env` 选择。

[普通对话](plugins/packages/ui-chat/README.md) 按需安装。在 Web Profile 启用本版本的 [ui-chat 归档](tgz/dsh-plugin-ui-chat-0.2.3-alpha.3-0.2.1.tgz) 后，可点击侧栏文件夹右侧的「新建对话」按钮直接提问，沿用原生会话和文件预览。临时文件保存在账号执行机的 `~/.tmp/YYYY-MM-DD/session-<UUID>/`。选择工作区后沿用项目会话的权限和目录。

[知识库插件](plugins/packages/ui-rag/README.md) 按需安装。在 Web Profile 安装并启用本版本的 [ui-rag 归档](tgz/dsh-plugin-ui-rag-0.2.3-alpha.3-0.1.42.tgz)。首次启动生成知识库数据空间 ID，随后按 [原件存储部署说明](docker/rag-storage/README.md) 配置 SSH 主机与 Web，完成后再上传文档。

[知识库测评](plugins/packages/ui-rag-eval/README.md) 从侧栏直接打开。启用知识库后可安装同版本的 [ui-rag-eval 归档](tgz/dsh-plugin-ui-rag-eval-0.2.3-alpha.3-0.1.12.tgz)，默认显示综合大屏，支持按文档生成问题，题集和报告归当前账号所有，运行时可选单库、多库或全部已启用库。

运行监测已并入知识库测评。「测评报告」之后的「检索」「索引」「读取」按权限显示。升级前先从 Web Profile 移除原独立监测包，保留监测数据，再安装合并后的测评包。

### 更新现有部署的插件

同一 DSH 版本内更新插件时，沿用现有镜像。把新归档放入部署目录的 `plugins/`，通过 Web Profile 安装该归档，再重启容器并核对已安装的插件版本。插件归档和 Profile 分别来自 `plugins/` 和 `data/` 挂载。

旧 Alpha.3 镜像可通过文件挂载加载子智能体兼容补丁。将与镜像版本匹配的补丁存放在部署目录的 `overrides/subagent/0.2.3-alpha.3/index.js`，并只读挂载到容器的 `/opt/dsh/node_modules/@deepseek-ai/dsh-subagent/lib/index.js`。重启继承该挂载，重建容器时需重新声明。标准 `start.sh` 只接受三处默认挂载。[挂载校验](docker/start.sh)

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

从本版本目录运行。插件源码在 `plugins/packages/`。使用 Node.js 24.22.3 及以上的 24.x，或 26.13.1 及以上版本。使用 pnpm 11.28.5，以下以 `harness-patches` 为例。[插件开发与打包](plugins/README.md)

```bash
pnpm --dir plugins install --frozen-lockfile
node plugins/scripts/check-versions.mjs
pnpm --dir plugins --filter dsh-plugin-harness-patches run check
pnpm --dir plugins --filter dsh-plugin-harness-patches run pack
node plugins/scripts/check-packages.mjs harness-patches
```

`pack` 会运行插件的构建脚本，归档写入 `plugins/.cache/packages/`。验证通过后把相应归档放入 `tgz/base/` 或 `tgz/`，更新本版本 Web Profile 的文件名和插件版本。[Web Profile](docker/profile/package.json)

在 [Dockerfile](docker/Dockerfile) 中核对官方标签 `dsh-v0.2.3-alpha.3` 和对应提交。修改完成后，用本版本的 `docker/install.ps1` 或 `docker/install.sh` 重新构建，并使用独立部署目录验证登录和文件读写。
