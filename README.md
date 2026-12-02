# DSH 开发与部署

本工作空间使用 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的官方发行包和自研插件。当前官方基线为 DSH `0.2.2-rc.3`，提交 `39163dd30f703a79079e2d2446545cff3c453738`。官方源码位于 `harness`，自研插件位于 `plugins`。移动端目前处于产品规划阶段。

自研插件在 [plugins/packages](plugins/packages) 独立开发，通过官方 Profile、Bundle 和公开扩展点安装。已验收的安装包在 [plugins/tgz](plugins/tgz)。功能和验收口径见 [需求功能清单](openwiki/project/requirements.md)。

## 新电脑从这里开始

- Windows 直接运行 Web 时，按 [本地开发启动](deploy/本地开发启动.md) 安装固定版本的官方 DSH 和外置插件。
- Docker 部署时，从 [部署说明](deploy/docker/Docker启动部署.md) 中的构建命令开始。Dockerfile 会安装原版 DSH，插件使用随附的 `plugins/tgz/`，数据库和 SSH 配置在新电脑重新填写。
- 修改插件源码时，在 `plugins/` 使用 pnpm 按锁文件安装依赖，再执行现有构建脚本。此副本保留构建所需文件，测试源码已省略。

随附的 [官方 Harness 源码](harness/README.md) 来自上面的基线提交。源码副本省略测试、缓存、已安装依赖和 Git 历史。


## 本地启动与 Docker 部署

Windows 本地开发从 CMD 或 PowerShell 启动官方 DSH，通过 `web` Profile 加载企业插件，访问 `http://127.0.0.1:3080`。Web 终端和智能体按登录账号连接 Debian。[本地开发启动](deploy/本地开发启动.md)

Docker 镜像 `dsh-server:0.2.2-rc.3` 提供官方 DSH 服务端及 Web 资源。部署者将企业插件归档放入外部目录，在 `web` Profile 声明所选 Bundle。容器从持久化 Profile 安装并加载这些插件，宿主机端口默认发布到 `127.0.0.1:3080`。[Docker 启动部署](deploy/docker/Docker启动部署.md) · [环境变量示例](deploy/.env.example)

## Windows 和 macOS 桌面端打包

官方安装包构建依赖 Git 元数据和随源仓库提供的打包验证资源。要从源码重新打包 Desktop，请在单独目录检出上述提交的完整官方工作树，按官方工具链声明准备 Node.js 和 pnpm，然后在该检出目录执行 `pnpm install --frozen-lockfile`。所有安装包构建都要求在构建进程设置 `DSH_DESKTOP_DEFAULT_SERVER_URL`，其值会内置到安装包，作为客户端首次连接的默认地址。本机测试包使用 `http://127.0.0.1:3080`，远端部署填写实际对外的 HTTPS 地址。

在完整的官方检出目录用 Windows PowerShell 执行：

```powershell
$env:DSH_DESKTOP_DEFAULT_SERVER_URL = 'http://127.0.0.1:3080'
corepack.cmd pnpm run package:desktop:win:x64:unsigned
```

在 Mac 上进入完整的官方检出目录，按目标架构选一条，替换示例地址：

```sh
DSH_DESKTOP_DEFAULT_SERVER_URL=https://dsh.example.com pnpm run package:desktop:mac:arm64:unsigned
DSH_DESKTOP_DEFAULT_SERVER_URL=https://dsh.example.com pnpm run package:desktop:mac:x64:unsigned
```

| 目标 | 构建机器 | 测试包输出（相对于 `harness`） |
|---|---|---|
| Windows x64 | Windows x64 | `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/` 下的 `.exe` |
| Mac Apple Silicon | Apple Silicon Mac | `apps/desktop/.desktop-build/targets/mac-arm64/unsigned-artifacts/` 下的 `.dmg` |
| Mac Intel | Intel Mac，或已安装 Rosetta 的 Apple Silicon Mac | `apps/desktop/.desktop-build/targets/mac-x64/unsigned-artifacts/` 下的 `.dmg` |

Windows 测试包需要 `apps/desktop/.env.windows` 或通过 `DSH_PACKAGING_CONFIG_DIR` 和 `DSH_PACKAGING_PRESET` 指定的测试 preset。构建时填写应用 ID 和打包流程要求的 HTTPS 更新策略配置，客户端的默认 DSH 连接地址由上面的构建变量单独指定。参见 [Windows 配置模板](harness/apps/desktop/.env.windows.example) 和 [桌面端工具链与正式签名说明](harness/apps/desktop/packaging/README.zh.md)。打包生成安装文件，可供后续安装和验收。

## 插件开发和验收

```powershell
.\plugins\dev.ps1 -Action check
.\plugins\dev.ps1 -Action build -Plugin persistence-postgres
```

组件交付应记录源码、版本、归档摘要和验证范围。安装和加载后再核对运行中的实际版本与功能，组件测试和隔离环境仅覆盖各自的验证范围。插件包及接口见 [多插件开发说明](plugins/README.md)，上游架构见 [Harness 应用架构](harness/docs/architecture.md)。

## Web、Desktop 和隔离边界

企业插件统一安装并运行在原版 DSH 的中央 Profile。中央服务负责平台账号、工作区元数据、会话、聊天附件和全局模型。新注册账号直接启用为普通成员。Web 的终端、代码和项目文件操作通过 SSH 在对应 Linux 账号下执行。平台管理操作按权限由中央服务校验。企业 Desktop 的连接与部署方式留待后续阶段确认。

浏览器上传的是文件副本。网页访问本机目录需要用户明确授权的文件接口、本地代理或同步机制。上游 `fs-local` 的 `cwd` 是相对路径基准，默认 `fs-sandbox` 主要约束修改。上游默认 Web 的已认证浏览器共用 `browserPeer`，身份为 `owner`，与本项目的正式账号和平台管理员是不同的授权层。多 Workspace 主要用于项目与会话组织。要隔离互不信任的用户，需要独立 Host、`DSH_HOME`、工作目录和凭据，并按部署范围落实操作系统或容器的文件、网络和进程权限。附件工具的访问范围随 Host 和附件存储边界确定。参见 [本机文件后端](harness/packages/fs/fs-local/README.md)、[文件修改沙箱](harness/packages/fs/fs-sandbox/README.md)、[浏览器认证](harness/packages/client/connection/README.md) 和 [资源授权](harness/packages/api/remote-access/README.md)。

通用 Host 插件通过 Cordis 服务复用，页面、面板和工具卡片通过 Web 客户端插件接口在两端复用。依赖 Electron、系统托盘、原生窗口或平台二进制的插件需按平台适配。插件安装、启用和配置跟随实际 profile，复用归档时核对 DSH 和 peer 版本以及平台要求。参见 [客户端插件加载](harness/packages/client/modules/README.md) 和 [插件管理](harness/packages/boot/plugin-manager/README.md)。

## 修改记录和升级

在 Codex 桌面端打开「代码审查」，粘贴 GitHub Pull Request 链接后，选择「更改」查看代码差异。

官方升级以纯净发行版本为基线，按 [需求功能清单](openwiki/project/requirements.md) 核对公开扩展点、独立插件与部署装配。版本验收覆盖实际功能、运行位置和数据隔离。参见 [工作空间协作规则](AGENTS.md)。


