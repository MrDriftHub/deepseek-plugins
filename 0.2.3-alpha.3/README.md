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

[普通对话](plugins/packages/ui-chat/README.md) 按需安装。在 Web Profile 启用本版本的 [ui-chat 归档](tgz/dsh-plugin-ui-chat-0.2.3-alpha.3-0.2.13.tgz) 后，可点击侧栏左上角的品牌区或「聊天」组右侧的「新建对话」直接提问。「聊天」组在工作区分组视图中常驻，集中显示无工作区会话，沿用原生会话和文件预览。临时文件保存在账号执行机的 `~/.tmp/YYYY-MM-DD/session-<UUID>/`。选择工作区后沿用项目会话的权限和目录。平台管理员在「设置 → Chat」中管理普通对话的身份和补充提示词。普通对话可按插件包名屏蔽提示、上下文、工具和技能，见[索引采集与更新](plugins/packages/ui-chat/scripts/capability-index/README.md)。

[记忆插件](plugins/packages/memory/README.md) 按需安装。[本版本归档](tgz/dsh-plugin-memory-0.2.3-alpha.3-0.3.2.tgz) 为四个官方 Web 预设提供自动压缩和手动 `/compact` 命令。在侧栏「记忆管理」维护本人的长期记忆、查看候选和会话检查点、验证召回。管理员可在「记忆管理 → 设置」按模型调整压缩参数、预览触发点，并编辑全站摘要提示词。使用自定义预设或已覆盖预设配置时，安装前请先核对合成结果。

[知识库插件](plugins/packages/ui-rag/README.md) 按需安装。在 Web Profile 安装并启用本版本的 [ui-rag 归档](tgz/dsh-plugin-ui-rag-0.2.3-alpha.3-0.1.58.tgz)。在「设置 → RAG → 数据库存储」选择存储引擎并配置业务库连接，目前支持 PostgreSQL。配置账号 SSH 工作区后，知识库通过现有文件服务保存[原件](plugins/packages/ui-rag/README.md#数据和公开服务)。

[监控中心](plugins/packages/ui-request-diagnostics/README.md) 可单独安装[本版本归档](tgz/dsh-plugin-ui-request-diagnostics-0.2.3-alpha.3-0.1.23.tgz)。在「监控中心 → 设置 → 数据库连接」连接独立 PostgreSQL Schema 后，已登录账号共用全服请求、关键词、活跃人数、按模型统计的词元用量与缓存命中率、服务器和服务性能统计，也可查看全服异常和命中详情中的字段原文。全局配置沿用平台写权限。

[知识库测评](plugins/packages/ui-rag-eval/README.md) 从侧栏直接打开。启用知识库后可安装同版本的 [ui-rag-eval 归档](tgz/dsh-plugin-ui-rag-eval-0.2.3-alpha.3-0.1.18.tgz)，默认显示综合大屏，支持按文档生成问题，题集和报告归当前账号所有，运行时可选单库、多库或全部已启用库。

在「知识库测评」的「测评报告」之后，按账号权限显示「检索」「索引」「读取」三个运行监测页签。

### 更新现有部署的插件

浏览器页签的产品名由宿主在构建时写入。[Dockerfile](docker/Dockerfile) 默认使用 `YuJun`，可通过 `docker build --build-arg DSH_CLIENT_TITLE=YuJun` 指定。侧栏、图标和首页山景由 `ui-brand` 提供，普通对话首页需配套 `ui-chat` 0.2.4 或更高版本。

修改页签产品名后，需用新镜像重建容器。只更新主题包会沿用镜像里的旧名称，单独复制进容器的文件也会在重建时丢失。已有部署运行 `install` 后，候选镜像保存在 `docker/.dsh-images/`，切换前原服务仍在使用旧镜像。切换后刷新工作台，打开「知识库测评」等全局面板，确认页签为 `YuJun`，再打开已有对话，确认页签为「会话名 — YuJun」。登录页标题和侧栏图标由其他入口提供，需分开核对。

同一 DSH 版本内更新插件时，沿用现有镜像。把新归档放入部署目录的 `plugins/`，通过 Web Profile 安装该归档，再重启容器并核对已安装的插件版本。插件归档和 Profile 分别来自 `plugins/` 和 `data/` 挂载。

标准 [start.sh](docker/start.sh) 只接受部署目录下的 `data/`、`plugins/` 和 `ssh/` 三处挂载。重建已有容器前，先核对实际挂载和目标镜像，避免丢失额外配置。

## 开发

从本版本目录运行。插件源码在 `plugins/packages/`。使用 Node.js 24.22.3 及以上的 24.x，或 26.13.1 及以上版本。使用 pnpm 11.28.5，以下以 `harness-patches` 为例。[插件开发与打包](plugins/README.md)

```bash
pnpm --dir plugins install --frozen-lockfile
pnpm --dir plugins run check:versions
pnpm --dir plugins --filter dsh-plugin-harness-patches run check
pnpm --dir plugins --filter dsh-plugin-harness-patches run pack
pnpm --dir plugins run check:packages --built harness-patches
```

`pack` 会运行插件的构建脚本，归档写入 `plugins/.cache/packages/`。验证通过后把相应归档放入 `tgz/base/` 或 `tgz/`，更新本版本 Web Profile 的文件名和插件版本。[Web Profile](docker/profile/package.json)

在 [Dockerfile](docker/Dockerfile) 中核对官方标签 `dsh-v0.2.3-alpha.3` 和对应提交。修改完成后，用本版本的 `docker/install.ps1` 或 `docker/install.sh` 重新构建，并使用独立部署目录验证登录和文件读写。
