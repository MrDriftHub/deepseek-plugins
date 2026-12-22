# DeepSeek Harness 插件工作区

在目标版本目录执行命令。当前使用 [0.2.3-alpha.3](0.2.3-alpha.3/README.md)，详见[插件开发](0.2.3-alpha.3/plugins/README.md)和[构建部署](0.2.3-alpha.3/docker/README.md)。历史版本沿用各自说明。

## 版本与目录

- 升级 DSH 时按完整版本号新建目录，保留已交付版本。对齐官方标签、提交 SHA、`engines.dsh`、依赖和锁文件。相邻的 `../deepseek-harness/<版本>/` 仅供查阅。
- 插件放在 `plugins/packages/`，目录名与包名统一为 `dsh-plugin-类别-功能`。类别为 `core`、`app`、`tool`、`system`、`theme`、`compat`。
- 通用构建和检查脚本分别放在 `plugins/scripts/build/`、`plugins/scripts/check/`。专用脚本留在所属插件的 `scripts/`。

## 插件边界

- 插件独立构建，通过 Cordis 公开槽位和服务协作。可使用已安装依赖的公开接口，禁止引用 Harness 源码、其他插件实现或项目级共享组件。
- 自研插件直接修改自身实现。宿主或内置插件的兼容问题优先通过公开扩展点解决。必要补丁统一由 `dsh-plugin-compat-harness` 维护，运行期条目可独立停用。构建期补丁在镜像中校验并应用，账号隔离不能依赖可关闭的 Web 条目。
- 各插件通过 `access.permissions` 自行注册受控页面和操作。客户端使用 `access.state`，服务端使用 `access.authorize`。页面不可见时后台服务仍正常运行。
- 服务端核验账号、权限和资源归属。会话与应用状态存入 PostgreSQL 的 `dsh` schema。附件和知识库原件通过 `platform.accountFiles` 存入 SSH 环境。
- 工作区命令、终端和命令沙箱运行在 SSH 服务器上。Workflow 编排和 `run_code` 运行在 Web 隔离进程中。SSH 不可用时禁止将用户命令转到 Web 主机执行。

## 开发与交付

- **新增任何兜底机制前，必须先说明触发条件、具体行为和影响，并取得用户对该方案的明确同意。** 未经同意，缺失的结果保持缺失，不得擅自补值、截取原文替代生成结果、切换数据源或自动降级。用户同意开发功能不代表同意新增兜底机制。
- 简单文案或样式调整直接构建打包。复杂改动先在独立环境测试，再用干净的官方 Web Profile 验证候选包。涉及权限时分账号验证。
- 界面遵循 [UI 规范](.agents/skills/ui-design-standards/SKILL.md)，优先复用宿主公开组件、图标和主题变量。指定 Safari 验收时，在 macOS Safari 从 3080 真实入口操作，按需由用户登录。区分实测与未验证项，截图遮挡敏感信息。
- 测试和夹具留在本地 `tests/`。日常使用 `main`，交付标签固定对应源码、Dockerfile 和归档。

## 插件更新与本机 3080 部署

所有自研插件统一按以下流程更新。共享 [3080 服务](http://127.0.0.1:3080) 由主服务协调方串行部署。`dsh-plugin-app-rag` 每次修改后都要发布到 3080。

1. 修改插件源码，递增插件自身版本，同步更新 `version` 和 `package.json`。
2. 构建、测试、打包，核对 `plugins/.cache/packages/` 中候选包的包名和版本。
3. 将验收通过的 `.tgz` 放入仓库根目录下的 `0.2.3-alpha.3/docker/plugins/`。按包内 `package.json` 的 `name` 移除同一插件的旧包，每个插件只保留一份当前归档。
4. 按 [`docker/dsh/plugin`](0.2.3-alpha.3/docker/dsh/plugin) 选择自研插件，核对站点原有启用顺序和停用项。使用与 Web 镜像相同的目标平台在构建端通过官方 CLI 安装，用 [Dockerfile](0.2.3-alpha.3/docker/dsh/Dockerfile) 的 `volumes` 阶段将配套的 `package.json` 和完整 `node_modules/` 导出到 `plugins/.cache/` 下的独立临时目录。在隔离环境验证候选挂载和账号边界。
5. 核对 3080 的容器、镜像和实际挂载。仅在宿主机 `$HOME/docker-data/deepseek-harness/volumes/` 保留运行文件，Web 只读挂载 `conf/`、`package.json` 和 `node_modules/`。首次部署用 `volumes-init` 在宿主机初始化，更新时保留原 `conf/`。项目内不保留挂载目录副本，不复制站点配置或密钥。
6. 执行 `docker stop deepseek-harness`，保留原清单和依赖目录用于回退，再将已验证的两项成对替换到本机运行目录。执行 `docker start deepseek-harness`，核对启动日志、实际加载版本和受影响页面。失败时停机并成对恢复，复验后清理本次临时文件。

目标机直接加载已安装的插件，启动时不处理 `.tgz`。普通插件更新无需重建镜像或重启 Debian。改动 Docker 启动流程、镜像内的隔离声明或宿主构建期补丁时，须重建并验证 Web 镜像，按三项挂载重建 Web 容器，保持原有网络、端口和安全参数。

## 开发阶段的数据处理

- 项目尚未投产。直接更新当前实现和空库初始化逻辑。开发数据迁移、回填和清理按一次性任务处理，不在插件或启动流程中保留兼容逻辑。首次投产前重新确认升级策略。
- 临时文件放在 `plugins/.cache/` 独立子目录，验收后清理本次临时文件和测试环境。临时脚本、凭据和运行数据不得提交或打包。未经授权不得删除已有数据。
