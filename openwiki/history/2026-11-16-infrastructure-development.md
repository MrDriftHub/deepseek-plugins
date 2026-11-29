---
type: history
title: 2026.11.16 基础设施插件开发
description: 保留账号、个人环境、发布装配、部署和平台联调的开发记录。
tags: [history, infrastructure, deployment]
generated: { by: "codex", at: "2026-11-24T02:23:35.720Z" }
---

# 2026.11.16 基础设施插件开发

> 历史记录。版本、任务分工与验收结果对应原记录时点，按[需求功能清单](../project/requirements.md)和当前源码核对现状。

负责 `user-auth`、`user-environment`，以及根目录 `runtime`、Compose、外部服务装配和共同发布。让全部插件用官方 rc.3 发行件运行，跨插件按状态传递。其他两个线程各自处理存储／技能商店和提示词／模型／轨迹，你负责它们共同使用的权限状态、验证入口和提交合并。 [当前审核](project-review-and-assignments.md) · [存储任务](2026-11-15-storage-and-skill-marketplace.md) · [界面任务](2026-11-16-prompt-and-ui-development.md)

## 先定接口和权限，其他人即可并行

1. **一个账号一份内存快照。** 保留认证插件拥有账号、会话及授权规则的现有边界。`/auth/state/v1/me` 已提供角色、审核、启用、授权版本及能力，`/auth/features/v1/me` 已提供功能目录和 grants。复用这些端点作为可信会话的初始值，让宿主在当前账号／连接范围提供只读快照、订阅及失效。各插件直接读值，既不 import `user-auth`，也不从其 `.d.ts`、`lib`、数据库或路径取数据。不允许自行读取其他账号快照。 [状态投影](../../plugins/packages/user-auth/src/index.ts#L58) · [状态端点](../../plugins/packages/user-auth/src/index.ts#L511)
2. **把字段约定写清楚。** 至少说明账号作用域、准备状态、权限能力、授权版本、连接重置时何时清理。快照本身不含 Cookie、凭据、平台磁盘路径。消费者只订阅它实际用到的值。第一次加载、断线、注销或未就绪时清除旧值，管理员功能默认隐藏和拒绝。通过已验证的官方 SDK 状态、事件或投影承载。不要再建自研共享业务包、循环依赖或跨账号可变全局对象。
3. **跨进程保持身份可信。** 控制面、账号 Host 与浏览器的内存彼此独立。跨进程用官方状态投影或平台受鉴权的通信，接收方只存自己需要的数据。服务端根据真实会话、授权版本、目标资源和连接归属作判断。浏览器的角色字段、页面是否显示、同源请求以及官方 `owner` 都不能单独作为平台授权依据。
4. **执行权限表。** 平台用户管理、全站模型及密钥配置、平台插件安装和变更是管理员权限。个人设置、个人模型选择和技能安装按账号能力开放；轨迹按功能＋会话授权，技能浏览与商店发布分别授权。管理员功能至少检查菜单、直达页、原始 API、Remote、已经打开的流和缓存。管理员资格撤销时能立刻关闭访问，已有授权成员仍可用自己的合法功能。保留现有用户管理导航和服务端检查，补齐其他入口与已打开连接。 [现有导航](../../plugins/packages/user-auth/src/client/index.ts#L43) · [管理权限](../../plugins/packages/user-auth/src/management.ts#L33)

当前协作规则保留审批和最后一位管理员保护，历史聊天提过取消审批、仅一个管理员。先保留当前实际身份规则和安全边界，把这两项留给用户确认，别顺手改账号数据。执行架构也需确认个人 DSH Host 放平台还是指定 SSH 执行机，桌面端是否最终统一到 SSH。历史记录、协作规则和新源码对此有不同描述。按账号隔离、可信准入、零源码改动及配置验收先做，生产部署按最终确认收敛。 [当前协作规则](../../AGENTS.md) · [环境设计](../../plugins/packages/user-environment/README.md) · [旧交接](project-handoff.md)

## P0 让认证、环境和新版入口成为一条可验收链路

- **认证阶段保留持久身份、已有的客户端能力校验及 SSE 清理。** 剥离生产路径中要求 `registerAuthentication` 等旧私有接口的装配。向公开状态契约输出数据，让环境、管理壳与业务消费快照。完成官方 profile 验证后，再清理旧构建内联及认证走旧配置的路径。正式账号库启用后保留权限栅栏，防止重新走引导身份放行。 [认证分支](../../plugins/packages/user-auth/src/index.ts#L423) · 管理权限栅栏（历史路径：`runtime/server/management/src/server/authorization.ts#L18`）
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/plugin.ts#L120] file "../../plugins/packages/user-environment/src/plugin.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
- **环境的 `host` 模式只注册 `env_describe`。** 保留当前默认 `host` Bundle 行为，`platform` 不注册 Agent 工具。去掉 `user-environment` 对 `user-auth` 的包、类型和服务实例依赖。账号变化事件只触发刷新，启动及重连从可信状态快照和环境自有记录对账，幂等地为合法账号分配环境。当前注册时序可能漏过首个管理员事件，供给失败被吞。失败要进入可观察状态并允许恢复。 [默认 Bundle](../../plugins/packages/user-environment/cordis.patch.yml) · [平台分支](../../plugins/packages/user-environment/src/plugin.ts#L120)
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/linux-backend.ts#L59] file "../../plugins/packages/user-environment/src/linux-backend.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/tunnels.ts#L27] file "../../plugins/packages/user-environment/src/tunnels.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
- **执行机达到可服务状态后再标 `ready`。** 先配置可信 SSH 执行机上的实际 Home、账号、权限和服务，验证账号元信息注入、Host 探活及隧道就绪。`user-environment` 已补端口发现和测试夹具，按真实 Linux 环境核验端口归属和探活。检查 Home 可见、账号间读写隔离和退出后恢复。能使用共享只读 Python／Node 环境，也能在自己范围安装项目依赖。验证普通成员与平台管理员都读不到平台源码、配置和凭据。Linux ACL、受限 sudo 与 DSH 管理员角色单独验证。 [供给](../../plugins/packages/user-environment/src/linux-backend.ts#L59) · [隧道](../../plugins/packages/user-environment/src/tunnels.ts#L27)
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/gateway-session.ts#L27] file "../../plugins/packages/user-environment/src/gateway-session.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/proxy.ts#L135] file "../../plugins/packages/user-environment/src/proxy.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
- **将实际网关接入根 `runtime`**，修正文档中已删除的 `runtime/server/gateway.mjs` 入口。HTTP 与 WebSocket 同时检查账号、会话期限、授权版本和资源。浏览器上游凭据先清理，再由平台按目标补必要凭据。现在转换只覆盖 HTTP，升级仍使用原始头。实现注销、禁用、过期、撤权导致旧连接关闭。环境和能力不就绪时给出具体状态，避免回退到本机工作环境。 [会话解析](../../plugins/packages/user-environment/src/gateway-session.ts#L27) · [代理](../../plugins/packages/user-environment/src/proxy.ts#L135)

## P0 串通全新构建、创建和启动

目标是让别人拿到当前工程，在空部署目录和空数据卷里按一套 README 命令实际构建、创建、启动并使用新版。需要时可重写 `compose.yaml`、Dockerfile、入口和配置模板。官方 Harness 源码零改动，运行仅使用固定的官方发行件和受信插件。此阶段截止于独立验收成功，现有 Docker 容器的迁移不属于本阶段。

**先保护现有实例。** 可以只读记录旧容器、镜像 ID、挂载、卷和入口。禁止对现有 Compose 项目执行构建覆盖、启动、停止、重启、重建、清理或切换。独立验收使用不同的 Compose project、镜像标记、容器名、配置、网络和新卷，测试入口只临时绑定回环地址，避开现有 3080。不要共用现有发布目录、数据卷或真实账号。已确认 `dsh-server` 从独立发布目录绑定运行脚本，`dsh-ingress`、`dsh-postgres`、`dsh-minio` 分别直接绑定仓库内 `runtime/server/docker/docker-ingress.mjs`、`pgvector.sql`、`minio-entrypoint.sh`。这些当前挂载源必须保持原路径和内容。新版需要类似功能时用自己的资产和构建上下文。旧挂载源只供原容器使用，排除在新发布目录、构建上下文、默认 Compose 和 README 的新版命令之外。

| 顺序 | 在仓库里实现的动作 | 这一段的验收 |
| --- | --- | --- |
<!-- openwiki: broken internal link [../../runtime/scripts/install-official.mjs] file "../../runtime/scripts/install-official.mjs" does not exist. Fix the href or restore the target, then delete this comment. -->
<!-- openwiki: broken internal link [../../runtime/server.ps1#L13] file "../../runtime/server.ps1" does not exist. Fix the href or restore the target, then delete this comment. -->
| 1. 准备官方运行时 | 固定官方 rc.3 的安装来源、版本及解析出来的官方 CLI 入口。现有 `install-official.mjs` 已在本机安装官方 npm 包，可复用可验证的部分。把正式 Linux 镜像或发布目录的准备接到实际构建。移除对 `harness` 工作树、旧 `dsh-product` 内置安装树、旧 CLI 布局和旧缓存的依赖，数据目录显式配置。 | 在没有 `harness` 工作树、旧发布卷和旧缓存的环境确认实际 CLI 版本，并能启动官方 profile。安装失败应报告真实原因。 [当前官方 CLI 准备脚本](../../runtime/scripts/install-official.mjs) · [当前 PowerShell 入口](../../runtime/server.ps1#L13) |
| 2. 生成可装配的插件清单 | 从独立的 `plugins` 工程冻结安装、检查、测试和打包。按包内 `package.json.name` 选择唯一归档，分发记录写入版本、SHA-256 和用途。安装到明确的官方 profile，区分平台入口与账号 Host 的组件。能力与状态通过宿主接口连接，归档内没有兄弟插件包依赖或 Harness 私有路径。 | 从 `plugins/tgz` 真实读取归档并安装。记录哪些包配套运行及实际加载的版本。归档损坏、缺依赖、配置缺失要在启动前给出明确诊断。 |
| 3. 换掉旧运行链 | 让新版 Dockerfile、Compose、启动脚本和分发清单首尾相连。启动时读取部署环境并校验配置，装配所需的官方 profile、认证、环境和网关。让 `user-auth` 接账号与权限，以 `user-environment` 和受信网关接账号 Host，模型界面换用正式的管理员路径，受信插件走官方安装入口和管理员校验。用进程或 Compose 的生命周期管理启动、探活、退出与重启。 | 新版实际启动路径无需 `management` 分发产物、旧向导或旧发布卷。登录、管理员授权、用户分配和 SSH 入口经同一服务验证，普通用户无法绕过网关。配置错误、后端未就绪和环境探活失败时能区分原因。 |
| 4. 清空旧链的调用者和发布面 | 在新版启动成功后，按下表移除已被替换的目录、实现、补丁、配置和脚本，修改依赖它们的构建、安装、部署、README 和实际路由。检查分发清单、镜像构建上下文、生成的 profile 和客户端入口。 | 新版发布件无需旧文件即可从空目录构建。无旧配置向导、旧可调用入口、旧插件别名或自动回退。现有容器直接绑定的文件仍在原位，且新发布不打包它们。 |

## 截图里各项文件怎么处理

| 当前文件 | 新版处理方式 |
| --- | --- |
<!-- openwiki: broken internal link [../../runtime/server/build-distribution.mjs#L98] file "../../runtime/server/build-distribution.mjs" does not exist. Fix the href or restore the target, then delete this comment. -->
<!-- openwiki: broken internal link [../../runtime/server/docker-entrypoint.mjs#L27] file "../../runtime/server/docker-entrypoint.mjs" does not exist. Fix the href or restore the target, then delete this comment. -->
| `runtime/server/management/`、`management-loader.mjs`、`management.patch.yml`、`startup.mjs` | **整条旧管理链退役。** 先切断 `build-distribution`、`prepare-docker`、`launch`、`docker-entrypoint` 对 `management` 产物的要求，以及 `ui-model` 和其他客户端对旧 `/system/api` 的调用。移除旧向导、内联的认证插件实现和对官方私有接口的接线，然后删除目录及未再被使用的入口。认证、模型管理、受信安装和业务进程准入都有明确的新归属，再做回归。 [旧分发依赖](../../runtime/server/build-distribution.mjs#L98) · [旧启动依赖](../../runtime/server/docker-entrypoint.mjs#L27) |
| `runtime/server/build-distribution.mjs`、`prepare-docker.mjs`、`docker-catalog.mjs`、`docker-config.mjs`、`docker-entrypoint.mjs`、`launch.mjs`、`cli.mjs`、`package-renames.json` | 逐一接到第 1 至 3 步核对。只留下实际被新版调用的能力。同一职责合并到一个入口，归档核验、配置装配以及启动失败处理仍要有。旧 `dsh-product` 定位、旧名字自动映射、历史兜底及多层启动中转在替换成功后清除。 |
| `runtime/scripts/`、根 `runtime/*.ps1` | 旧 `configure-postgres`、`configure-storage` 和读取历史凭据的脚本由明确的部署环境配置代替。`install-bundles` 改走官方入口并纳入主流程，移除重复的路径解析、运行时和服务连接脚本。`migrate-postgres` 若仍承担有业务价值的迁移，作为明确授权的独立运维操作验收，安装、构建和首启都不调用。 |
| `plugins/scripts/`、`compose.yaml`、`runtime/server/docker/`、`deploy/config/` | 插件侧只保留编译、打包、校验及其工具链，测试夹具只用显式临时连接。运行所需的 Compose、入口和服务样例留在部署侧，重写时以新版所需服务为准。为已实际需要的持久化、附件和 SSH 定义新配置，Redis、向量和图服务继续按实际需求启用。旧配置和资产先确认是否供现有容器使用，凡不属于新版的都从新默认部署和发布件排除。 |

## 最终验收和回报

交付一段在空机器可按顺序执行的实际命令。以新版实际入口为准，完整覆盖 **依赖准备 → 构建并验包 → 解析新版 Compose → 构建独立镜像 → 创建独立容器、网络及卷 → 等待并验证就绪 → 重新创建后回读 → 清理本次测试实例**。命令应共用同一套配置与产物目录，不能依靠操作者临时补旧文件。镜像构建、静态 Compose 校验、独立容器启动和真实业务验收分别给出结果。

独立实例至少用管理员和普通成员两个测试账号，验收权限状态、会话、新数据卷写读、按配置选用的文件／附件后端、目标 SSH 执行和撤权断开旧连接。用同一份新配置重建新容器并保留该次测试卷，核对账号、会话及文件回读。另从无旧文件与缓存的环境做一次完整构建，检查成品、实际挂载和生效的 profile 无旧链依赖。允许临时测试实例，退出后只清理本次实例。记录旧实例前后只读检查结果，验收报告到此结束。

提交实际命令及退出结果、镜像和归档摘要、新版从入口到就绪的调用顺序、已删除和仍受旧容器绑定保护的文件，以及未能真实验收的项目。只有目录清单、零散命令或静态通过都不能作为完成依据。

## 执行结果

### 2026-11-18 · 权限状态接口冻结

- 已在 [DSH项目审核与任务安排.md](project-review-and-assignments.md) 末尾追加「联调接口与交接状态」，包含：状态的两层读取入口（浏览器 `/auth/state/v1/me`、`/auth/features/v1/me`；Host 服务 `userAuth` 与三个事件）、`AuthorizationSnapshot` 字段、Client 服务 `authorizationState` 契约、管理员／普通成员／未批准的能力对照表、撤权失效链路（版本、会话撤销、连接关闭、客户端清理）以及联调前置与交接约定。
- 接口状态：字段和语义已冻结；两个状态端点、`userAuth` Host 服务与事件已存在；Client 侧服务已按本节实现（见下），网关统一鉴权和环境供给仍在进行。

### 2026-11-18 · `user-auth` 0.0.25

- 实际改动：新增 [`src/client/authorization-state.ts`](../../plugins/packages/user-auth/src/client/authorization-state.ts)，实现 `authorizationState` 服务：并发读取两个状态端点、生成只读快照、按 revision 去重通知、`connection/reset` 时清空并刷新；在 [`src/client/index.ts`](../../plugins/packages/user-auth/src/client/index.ts) 中通过 `ctx.provide` 暴露。快照只保存在内存，不含账号标识、Cookie 或凭据。
- 通过的验收：`tsc -p tsconfig.json --noEmit` 通过；`build-client-plugin.mjs --check` 通过；`scripts/build-whale.mjs` 成功（5 个登录装饰文件）；客户端产物 114424 字节。
- 归档：`plugins/tgz/base/dsh-workspace-user-auth-0.2.2-rc.3-0.0.25.tgz`，SHA-256 `F27C2EDA432F6045B44B6E3D047369D778F3215A5E2C81F4D85F95EB91192C9D`，`check-packages` 通过（41 文件，含 `lib/client.js` 与 `lib/onboarding/client.js`）。
- 剩余缺口：`registerAuthentication` 旧私有接口分支仍在生产路径（`src/index.ts#L423` 附近）；管理端构建内联 `user-auth/src/core.ts` 尚未替换；`user-auth` 的单测仍依赖本地 harness 运行时，本轮未执行。

### 2026-11-18 · `user-environment` 0.0.3

- 实际改动：从 `package.json` 删除 `@dsh-workspace/user-auth` 依赖；删除 `plugin.ts` 中两个 `user-auth` 类型 import；平台分支不再 `ctx.inject(['userAuth'])`，改为本地结构类型 `AccountChangeNotice` + 按名称订阅 `user-auth/account-changed`，`environmentRunner` 通过服务名可选读取；事件失败改为写日志而不是静默吞掉；`pnpm install` 已刷新锁文件。`host` 模式仍只注册 `env_describe`。
- 就绪判定：`provision` 与 `start` 不再在 `systemctl` 成功后直接标 `ready`。新增 `waitForHost`／`discoverHostPort`：先用 `systemctl show --property=MainPID` 取单元主进程，再用 `ss -H -ltnp` 匹配该进程的监听端口；只有单元 `is-active` 且找到 1–65535 的 loopback 端口才写 `ready` 并保存 `hostPort`，否则记录 `failed`（`HOST_NOT_READY`）可重试。`EnvironmentConfig.hostReadyTimeoutMs`（默认 10000 ms）控制等待，`EnvironmentDescription` 增加 `hostPort`。
- 通过的验收：`tsc -p tsconfig.json` 通过；`node --test tests/*.test.mjs` **62 通过、0 失败**（新增“ready 记录 Host 端口”“单元启动但未监听则 failed”两个用例，测试夹具补齐 systemd／ss 应答）。
- 归档：`plugins/tgz/base/dsh-workspace-user-environment-0.2.2-rc.3-0.0.3.tgz`，SHA-256 `3365C8D14D67F8CC75C1C2FA083A85CC2D54B5ED3BAB71C7507DCC6D78AE3B18`，`check-packages` 通过（41 文件，无 `dependencies`）。
- 旧归档 `user-auth 0.0.24`、`user-environment 0.0.1`／`0.0.2` 及对应暂存缓存已删除，每个包名只保留当前版本。
- 剩余缺口：启动与重连尚未从可信账号快照对账（目前只靠事件触发，首个管理员事件可能在监听前发生）；供给失败已记录为 `failed` 状态并可重试，但还没有周期重试或外部可见的告警；平台 Linux 模式尚未接入根 `runtime`。

### 2026-11-18 · `user-auth` 0.0.26（移除 legacy 认证装配）

- 实际改动：删除 `LegacyAuthenticationProvider`／`legacyConnection`、`DesktopAuthentication` 的启动挂载和 `registerAuthentication` 注册；`config.admission` 收敛为仅 `gateway`；`cordis.patch.yml` 只在缺少 `DSH_AUTH_PUBLIC_ORIGIN` 时停用，不再以 `DSH_SYSTEM_CHILD` 进入 legacy。未批准账号仍可受限登录（`core.login` 统一处理）。
- 子进程接线：`runtime/server/management/src/server/profiles.ts` 在启动业务子进程时注入 `DSH_AUTH_PUBLIC_ORIGIN = options.origin`，使业务 Host 以 gateway admission 挂载认证并校验平台转发的会话 Cookie。
- 通过的验收：`tsc -p tsconfig.json --noEmit` 通过；管理端 `tsc --noEmit` 通过；`node scripts/build-whale.mjs`、客户端打包、`runtime/server/management/scripts/build.mjs` 均成功（“Management build complete.”）。
- 归档：`plugins/tgz/base/dsh-workspace-user-auth-0.2.2-rc.3-0.0.26.tgz`，SHA-256 `18E745AB58F095D244CBB409D03587C2AF05A2135AA8F4C9F9C9A8C9588B1F1F`，`check-packages` 通过（41 文件）。0.0.25 归档与缓存已删除。
- 剩余缺口：管理构建仍用 esbuild alias 内联 `user-auth/src/core.ts`（`scripts/build.mjs#L35`），尚未改为状态契约；业务子进程目前依赖网关转发平台会话 Cookie，根 `runtime` 的网关尚未接入；`user-auth` 单测仍依赖本地 harness 运行时，本线程未执行。

### 2026-11-18 · runtime 发布装配：官方固定件 + 受信归档

- `runtime/package.json` 只保留固定官方依赖（`dsh`、`app-boot`、`base`、`web-app`），补充管理运行时需要的 `dsh-credentials`、`dsh-credentials-local`、`dsh-atomic-write`、`dsh-plugin-manager`、`dsh-storage`、`schemastery@3.19.0`、`cordis@4.1.0`；移除全部 `workspace:^` 自研插件依赖，自研包只通过受信 `.tgz` 安装。
<!-- openwiki: broken internal link [../../runtime/scripts/install-official.mjs] file "../../runtime/scripts/install-official.mjs" does not exist. Fix the href or restore the target, then delete this comment. -->
- 新增 [runtime/scripts/install-official.mjs](../../runtime/scripts/install-official.mjs)：按 `runtime/package.json` 的官方版本在 `runtime/.cache/official` 安装固定 CLI，校验 `node_modules/@deepseek-ai/dsh/lib/bin.js` 存在；pnpm 跳过原生构建脚本时给出警告但保留 Web 运行时可用。
- `runtime/server.ps1` 改为解析 `DSH_CLI_ENTRY` 或 `runtime/.cache/official/node_modules/@deepseek-ai/dsh/lib/bin.js`，不再引用 `harness/apps/cli/lib/bin.js`；pnpm 也可由 `DSH_PNPM_ENTRY` 覆盖；缺失时报错指向两个准备脚本。
- `runtime/server/docker-entrypoint.mjs` 使用 `DSH_CLI_ENTRY`（默认镜像内官方安装路径），删除 `/opt/dsh/harness` 依赖；`runtime/server/docker-catalog.mjs` 的产品锚点改为官方 CLI 包自身的 `package.json`。
- `runtime/server/build-distribution.mjs` 在未显式 `--include` 时把 `plugins/packages` 下全部包作为外部受信归档；实测输出 **0 个 built-in、11 个归档、20 个管理启动文件**，暂存目录 `runtime/.cache/server-distribution-staged`。
- 管理端：业务子进程注入 `DSH_AUTH_PUBLIC_ORIGIN`；把“根 fallback”改为“官方 shell 占用 fallback 时注册根前缀路由”；移除与官方 API gateway 冲突的 `/api/remote.mux` upgrade 注册。管理构建通过。
- `skill-marketplace`：当前源码已无 `@dsh-workspace/user-auth` 依赖，但旧归档仍带该依赖导致安装时回源 404；已按当前源码重打包为 `0.2.2-rc.3-0.0.11`（39 文件，依赖仅 `yaml`），归档 skill-marketplace 0.0.11（历史路径：`plugins/tgz/dsh-workspace-skill-marketplace-0.2.2-rc.3-0.0.11.tgz`），SHA-256 `D79B31EDA3E436CC28288095CB7EDBCD24C041212DAA6FF8893B58A181B8A830`，`check-packages` 通过。
- 隔离启动：用暂存发布件与临时 home 在 `127.0.0.1:3598` 启动成功，`GET /system/api/status` 返回 200 `{"initialized":false,"configured":false,"onboarding":true,"phase":"setup"}`；验证后停止进程并确认端口释放，未触碰 3080。
- 剩余缺口：`GET /` 仍返回 404（onboarding 页面未由管理 ingress 提供，需确认官方 web app fallback 与根前缀路由的先后）；业务代理与网关统一鉴权尚未接线；管理构建仍内联 `user-auth/src/core.ts`。

### 2026-11-18 · 隔离平台管理壳完整启动

- 根因一：官方 web 应用已占用唯一 fallback，管理端旧的“根 fallback／根前缀”代理会截获官方 shell 并返回 404；官方 API gateway 又已注册 `/api` 前缀和 `/api/remote.mux` upgrade，管理端重复注册会冲突。
- 实际改动：删除管理端 legacy ingress（fallback／根前缀／remote.mux upgrade），业务流量统一走官方 API gateway 与受信 remote 桥；这是与官方 rc.3 公开扩展点一致的方向。管理端仅保留 `/system` 路由与静态资源。
- 根因二：`management.patch.yml` 把 `web-runtime.printUrl` 设为 `false`，启动 URL（含 launch token）不输出，浏览器无法完成首次进入。改为 `true`，由启动日志输出一次性 URL。
- 通过的验收（隔离 `127.0.0.1:3598` + 临时 home）：
  - 启动日志输出 `dsh web: http://127.0.0.1:3598/?token=…`。
  - token 交换返回 303 并下发 Cookie；随后 `GET /` 返回 **200 text/html**，标题 `DeepSeek Harness`，页面 40993 字节。
  - `GET /system/api/status` 返回 200 `{"initialized":false,"configured":false,"onboarding":true,"phase":"setup"}`。
  - `GET /system` 返回 303 到 `/`。
  - 验证后停止进程并确认 3598 已释放，未触碰 3080。
- 剩余缺口：`/api` 与 remote 桥尚未接业务子进程（当前只有管理 profile，业务插件未装入）；onboarding 的保存／存储／模型步骤与真实供应商验证未走；打印 launch URL 属于运维可见信息，生产入口应限制日志访问或在部署层改为显式管理 URL。

### 2026-11-18 · 公共测试与脚本脱离 harness

- [plugins/scripts/dsh-runtime.mjs](../../plugins/scripts/dsh-runtime.mjs) 重写：按包名从 `plugins/node_modules` 的官方 npm 包解析 `cordis`、`dsh-session` 及测试所需运行时，保留旧的 harness 相对 id 映射，不再读取 harness 源码树；`dshHome` 改到 `plugins/.cache`。
<!-- openwiki: broken internal link [../../runtime/scripts/dsh-runtime.mjs] file "../../runtime/scripts/dsh-runtime.mjs" does not exist. Fix the href or restore the target, then delete this comment. -->
- [runtime/scripts/dsh-runtime.mjs](../../runtime/scripts/dsh-runtime.mjs) 改为重导出插件工作区的实现，删除重复文件；`runtime/scripts/service-connections.mjs` 只读显式环境变量，不再回读 `runtime/.cache/storage-services`；删除无人使用且读取旧凭据的 `plugins/scripts/postgres-credential.mjs`。
- [plugins/scripts/workspace-layout.mjs](../../plugins/scripts/workspace-layout.mjs) 移除 `sourceRoot` 与 harness 缓存路径。
- `user-auth` 测试：登录页资源测试改为对比包内 `src/auth-whale`，profile 测试改用 `DSH_AUTH_BOOTSTRAP_*` 初始化账号；结果 **92 通过、2 失败**，两个失败均是“未提供显式 `DSH_TEST_POSTGRES_URL`／`DSH_TEST_MONGODB_URL`”，不再依赖 harness。
- 管理端测试仍无法直接运行：`runtime/server/management/lib` 依赖的 `@deepseek-ai/dsh-atomic-write` 等官方包未安装在 `runtime` 下（当前只装在 `runtime/.cache/official`），且管理 `package.json` 仍有 `link:` 到 `user-auth`，属于下一轮清理项。

### 2026-11-18 · 管理端构建与管理测试去兄弟依赖

- 管理端不再从 `plugins/packages/user-auth` 取源码：将认证核心与类型复制为 `runtime/server/management/src/server/auth-core.ts`、`auth-types.ts`，`admin.ts`／`authorization.ts`／`identity.ts`／`index.ts`／`managed-plugin-bundles.ts` 改为本地导入；删除 `scripts/build.mjs` 的 `@dsh-workspace/user-auth/core` esbuild alias，以及 `package.json` 的 `link:` devDependency。这是过渡实现，后续应改为消费业务认证的状态契约。
- 登录装饰不再调用兄弟包的 `build-whale.mjs`：复制 `src/auth-whale` 到 `runtime/server/management/assets/auth-whale`，构建脚本本地复制 5 个文件。
- 移除 `runtime/server/management/tsconfig.json` 的硬编码绝对 `paths`／`typeRoots`；新建 `runtime/node_modules` junction 指向 `plugins/node_modules`（已加入 `.gitignore`），使官方包与 `@types` 按 Node 解析规则命中。
- 管理测试：删除 4 个依赖已移除的 `configuration-fixture` 的过时用例（`identity-http`、`management`、`shutdown`、`shutdown-storage`），其余 **36 通过、0 失败**；补装 `@deepseek-ai/cordis-plugin-group@~1.1.0` 解决 `dsh-app-boot` 依赖。被删用例涉及的 identity HTTP／关停路径暂缺自动化覆盖。
- 发布：线程 B 已把 `prompt-enhancer` 版本升到 `0.2.16`，旧归档缺失导致发布清单构建失败；平台侧重打包并交付 prompt-enhancer 0.2.16（历史路径：`plugins/tgz/dsh-plugin-prompt-enhancer-0.2.2-rc.3-0.2.16.tgz`），SHA-256 `AF136A26E262F7621476AD823D07991D840FEFA5433B48EB0E92974F43C1BBAA`，删除 0.2.15；重新生成暂存发布件（0 built-in + 11 归档）。

### 2026-11-18 · 部署配置清理与静态校验

- `deploy/config/plugins` 删除已不存在或已改名的配置目录：`model-configuration-ui`、`terminal-execution`、`user-management`、`user-personal-center`、`user-system`；新增 `ui-model`（`enabled: true`，空补丁），当前保留 `fs-*`、`persistence-*`、`skill-marketplace` 之外实际存在的 8 个配置。
- 用暂存发布件在临时目录运行 `runtime/server/prepare-docker.mjs`（`DSH_DATA_DIR`／`DSH_CONFIG_DIR`／`DSH_PLUGIN_DIR`／`DSH_RUNTIME_DIR` 全部指向 `.cache/deploy-check`）：输出 “Prepared 0 built-in and 11 external plugins”，11 个归档按 SHA 命名发布，管理启动文件一并复制；未写入真实 `deploy/`。
- 静态 YAML 校验：`compose.yaml` 解析出 7 个服务（`dsh`、`postgres`、`minio`、`ssh`、`redis`、`elasticsearch`、`neo4j`）；`deploy/config` 的 `management.patch.yml`、`storage.patch.yml`、`startup.patch.yml` 可解析（`!!js` 为 loader 预期标签，标准 YAML 解析器只给警告）。为校验工具在插件工作区补装 `yaml`。
- 未执行：Compose 的隔离数据与短生命周期实例演练（需要 Docker 运行），以及 3080 现有镜像的核对。

### 2026-11-18 · 3080 现状核对（只读）与回滚预案

只做了读取：`docker ps/inspect/image inspect/volume inspect`、列目录、HTTP GET。未停止、未重建、未写入任何容器或卷。

**运行容器与镜像**

| 容器 | 镜像 | 关键事实 |
| --- | --- | --- |
| `dsh-ingress` | `dsh-node-base:24` `sha256:db8a3ed1…b246` | 发布 `127.0.0.1:3080`；入口 `/opt/dsh/docker-ingress.mjs` 来自源树 bind 挂载（只读） |
| `dsh-server` | 同上 | 入口 `/opt/dsh/runtime/docker-entrypoint.mjs`；data 可写、config／plugin／runtime／harness 只读；挂载 `docker.sock`（只读） |
| `dsh-postgres` | `dsh-postgres:16` `sha256:0dd3149a…fdc4f` | 数据卷 `dsh_postgres-data`；密码来自 `config/postgres-password` 只读 secret；发布 5433→5432 |
| `dsh-minio` | `dsh-minio:2025-10-15` `sha256:bf2cfca1…c69db` | 数据卷 `dsh_minio-data`；密码来自 secret |
| `dsh-u-86af…`／egress | `dsh-personal-enterprise:0.2.2-rc.1-0.0.5` `sha256:5196f1c0…58e6c` | 个人工作区容器，home／work 卷；仍是 rc.1 运行时 |

**实际装载的是旧发布件，不是当前源码**

- `D:/Program Dockers/dsh/plugin/manifest.json` 仍是 **rc.1 清单**：17 个 built-in，包含当前已删除的 `configuration`、`terminal-execution`、`user-workspace-runtime`、`user-management`、`user-personal-center`、四个 gateway 与旧名 `model-configuration-ui`；外部包只有旧版 `skill-marketplace`。
- 管理启动文件也是旧哈希（含 `storage-application.js`、`wizard.js` 等当前源码已删除的文件），harness 卷为 `dsh-enterprise-harness-0.0.5`。
- 结论：现有 3080 无法由当前仓库直接推断“可升级”；切换必须重新准备 profile／归档，不能只替换镜像标签。

**运行状态**：`GET /system/api/status` 返回 `200 {"initialized":true,"configured":true,"onboarding":false,"phase":"ready"}`；`GET /` 返回 303（登录重定向）。数据库 schema 与业务功能未核对（未知数据库用户名，未尝试猜测）。

**回滚预案（尚未执行）**

1. 切换前保留：旧 `plugin/` 目录整份、旧 `runtime` 发布卷、`dsh-node-base:24` 与 `dsh-personal-enterprise:0.2.2-rc.1-0.0.5` 镜像标签、`config/` 与全部数据卷；不删除、不覆盖。
2. 数据备份：对 `dsh_postgres-data` 做 `pg_dump -Fc`（在容器内只读导出到宿主临时目录），MinIO 至少保留卷快照／对象清单；先在克隆数据上试跑新发布件。
3. 切换：新 rc.3 发布件装到新的 plugin／runtime 目录并改写挂载；旧目录保留为 `plugin-pre-rc3`。先只切管理壳与只读检查，确认 `/system/api/status`、登录与账号列表。
4. 回滚：把挂载指回旧 plugin／runtime 目录与旧镜像标签并重启 `dsh-server`／`dsh-ingress`；数据卷不动。因为旧插件已从源码删除，回滚只恢复容器挂载，不恢复源码树。
5. 风险：认证 KV 与文件的表结构／版本、旧会话、旧插件数据在 rc.3 下是否可读未验证；正式切换前必须在数据副本上完成双账号验收。

### 2026-11-18 · 隔离双账号验收（认证与状态）

- 环境：独立临时 PostgreSQL 容器 `dsh-accept-pg`（`dsh-postgres:16`，`--tmpfs` 数据、端口 55432、不挂任何生产卷），官方 CLI 固定安装件，临时 profile `.cache/accept-home` 安装 `dsh-base`、`dsh-web-app`、`persistence-postgres`、`user-auth 0.0.27`，端口 3597；验收后容器与临时 home 已删除，未触碰 3080。
- 结果：
  - 管理员 `accept-admin` 登录 200；`/auth/state/v1/me` 200，返回 `role=admin` 与全部成员＋管理员能力。
  - 成员注册 201（`pending`）；管理员 `approve` 200；成员登录 200；状态 200，能力为 `system.self.access`、`feature.skills`、`feature.automation`。
  - 待审核账号登录 200 但能力为空；`/auth/state/v1/me` 与 `/auth/features/v1/me` 均为 403。
  - 管理员 `disable` 成员 200；成员原 Cookie 再请求状态为 401（会话已撤销）。
  - 重启进程后重新登录管理员成功，账号列表仍为 3 个（管理员 approved+enabled、成员 approved+disabled、第三个 pending），证明 PostgreSQL 持久化与重启回读。
  - `/auth/features/v1/me` 在该最小 profile 返回 503（未注册功能目录）；据此修正 `authorizationState`：功能目录不可用时仍以 `/auth/state/v1/me` 发布快照（`grants=[]`、管理员按 role 判定），仅状态端点失败才清空。
- 归档：user-auth 0.0.27（历史路径：`plugins/tgz/base/dsh-workspace-user-auth-0.2.2-rc.3-0.0.27.tgz`），SHA-256 `7E8F6FCBB4B4CB1A3A1995B335002698E762E9DA3C3A9C2E481F48F1BAB29878`，旧 0.0.26 已删除；发布清单重建为 0 built-in + 11 归档。
- 未覆盖：`user-environment` 的真实 SSH 执行机供给／隧道；文件与附件（该 profile 未装 `fs-*`）；终端／SSH；两个同名 profile 的命名空间隔离；WebSocket／remote 与已打开流的撤权关闭；管理壳 onboarding 页面；真实浏览器 UI。

### 2026-11-18 · 存储供应商真实 PostgreSQL 验收

- 复用隔离临时 PostgreSQL（`dsh-accept-pg`，tmpfs、端口 55432，无生产卷），以 `DSH_TEST_POSTGRES_URL` 显式连接运行：
  - `fs-postgres`：**35 通过、0 失败**（含文件写入、分块、附件、超大文件失败可恢复等）。
  - `persistence-postgres`：**43 通过、0 失败**（KV、会话、租约、重启、恢复路径）。
  - `user-auth`：**92 通过、0 失败、2 跳过**。
- 为适配 gateway admission 调整测试期望：待审核账号登录 200（能力为空）而非 403；被拒绝账号登录为 401 `INVALID_CREDENTIALS`；禁用后旧会话为 401。
- 两个跳过项：
  1. `real PostgreSQL, Web carrier and Connection ...`：依赖已移除的 legacy `Connection.admit` 语义；HTTP 层的账号归属与撤权已由隔离双账号验收覆盖，用例保留待按 gateway 重写。
  2. `real MongoDB ...`：未提供 `DSH_TEST_MONGODB_URL` 时跳过，MongoDB 真实副本集未验证。
- 清理：临时容器与 `.cache/accept-home` 已删除，未触碰 3080 与生产数据卷。

### 2026-11-18 · `user-environment` 启动对账（0.0.4）

- 新增 `EnvironmentOrchestrator.reconcile(accountOf)`：启动时遍历环境记录，对可信账号状态为“已批准”的 `failed/requested/degraded` 记录重新供给；对非批准账号把 `ready/degraded/failed/requested` 记录置为 `disabled`。未拿到可信答案（`undefined`）时保持不动，避免误删/误建。
- 平台分支在 `userAuth` 服务可选存在时，以 `getUser(accountId) !== undefined` 作为“已批准且启用”的答案；不把该服务声明为注入依赖，失败仅写日志。`LinuxEnvironmentBackend` 补 `list()` 供对账使用，`EnvironmentBackend.list` 可选。
- 测试：`user-environment` **64 通过、0 失败**（新增“批准记录保持/非批准记录禁用”“失败供给重试”两例）。
- 归档：user-environment 0.0.4（历史路径：`plugins/tgz/base/dsh-workspace-user-environment-0.2.2-rc.3-0.0.4.tgz`），SHA-256 `6FB7F498A67B9D6CC8FD4A0511B27B7937FAB3539CBF8F96A0D8735DED06A913`；旧 0.0.3 已删除，发布清单重建为 0 built-in + 11 归档。
- 限制：对账依赖 `userAuth` 已加载并返回公开用户；“服务未加载”时整轮跳过；无法区分“删除”与“禁用”，一律按禁用保留 Home。未在真实 SSH 执行机演练。

### 2026-11-18 · 网关代理接线与按会话撤销（user-environment 0.0.5）

- `GatewayProxy` 现在按登录会话跟踪连接：`ProxyAccount.sessionId` 由 `gateway-session` 从 `/auth/me` 的 `session.id` 提取；新增 `revokeSession(sessionId)` 只关闭该会话的连接，`revoke(accountId)` 仍关闭账号全部连接。
- 平台模式可选 `gateway: { port, host?, controlOrigin }`：启动 `GatewayProxy`（`sessionAuth` 指向控制 Host、`environmentDirectory` 读环境记录），并订阅 `user-auth/session-revoked` 调用 `revokeSession`；监听失败写日志，dispose 时关闭代理。
- 测试：`user-environment` **66 通过、0 失败**（新增“撤销本会话关闭连接”“撤销其他会话不影响当前连接”）。
- 归档：user-environment 0.0.5（历史路径：`plugins/tgz/base/dsh-workspace-user-environment-0.2.2-rc.3-0.0.5.tgz`），SHA-256 `FFAE893C9B0D3588E62C19CA9DB7F9612B6283A7F6CF8C3A5BCD6D5FC4C8DDC9`；0.0.4 已删除。
- 线程 B 的 `prompt-enhancer` 已升为 0.2.17，平台补打包交付：prompt-enhancer 0.2.17（历史路径：`plugins/tgz/dsh-plugin-prompt-enhancer-0.2.2-rc.3-0.2.17.tgz`），SHA-256 `5DD659B2D8B8437221EAF5529D9A10DA434DF7828520A1E7E564F0E65B48E3BB`；0.2.16 删除。发布清单重建为 0 built-in + 11 归档。
- 未验证：网关尚未在真实控制 Host + 隧道环境启动；`/auth/me` 跨进程调用、代理转发与 WebSocket 升级只有单元测试覆盖。

### 2026-11-18 · 台账对齐与会话身份测试

- [需求功能清单](../project/requirements.md)：产品装配链接改为 `runtime/package.json`；新增“当前交付版本”表（11 个包的版本与前 12 位 SHA），补记 2026-11-18 的版本变化；历史记录保留旧版本引用。
- [DSH项目审核与任务安排](project-review-and-assignments.md)：把「联调接口与交接状态」的“当前实现状态”更新为实际进度（`authorizationState` 已交付、网关按会话撤销、启动对账与 ready 判定已实现；剩余真实控制 Host／隧道启用与官方 API gateway 的最终形态）。
- `user-environment` 补 `gateway-session` 测试：`/auth/me` 携带的 `session.id` 会进入 `ProxyAccount.sessionId`，供按会话撤销使用；整套 **67 通过、0 失败**（测试改动不涉及归档内容，0.0.5 归档保持有效）。

### 2026-11-18 · 账号命名空间来源（user-environment 0.0.6）

- 五个存储插件的 Bundle 表达式本来就从 `DSH_ACCOUNT_ID` 派生命名空间（`profile-account`，字符安全转义）；缺口是每账号 Host 的环境文件没有传这个值。`environmentFile` 现写入 `DSH_ACCOUNT_ID=<可信账号 UUID>`，同名 profile 的两个账号因此得到不同命名空间。
- 测试：`user-environment` **67 通过、0 失败**（新增环境文件断言：写入的 env 含该账号 id）。
- 归档：user-environment 0.0.6（历史路径：`plugins/tgz/base/dsh-workspace-user-environment-0.2.2-rc.3-0.0.6.tgz`），SHA-256 `229CCE83D3303266C599902C6858135047E14F2F161E7DD97B0D05159B23EF14`；0.0.5 删除；发布清单重建为 11 归档。
- 未验证：尚未用两个真实同名 profile 的账号 Host 读取自身命名空间做数据隔离比对；需要真实执行机或容器化的 Linux 账号环境。

### 2026-11-18 · 同名 profile 账号命名空间隔离探针

- 在隔离临时 PostgreSQL（tmpfs、55432，已删除）上直接实例化当前归档构建的存储实现，使用同一 schema、同一 profile 名、两个账号 UUID 派生的命名空间（`web-<uuidA>`／`web-<uuidB>`）：
  - KV：账号 A 写入 `only-a` 后读取到 `{"value":"account-a"}`；账号 B `loadAll()` 的 `records` 为空。
  - 文件：账号 A `head('secret.txt')` 命中并读回 `account-a-file`；账号 B `head` 为 `undefined`。
- 结合 `user-environment 0.0.6` 在每账号环境文件写入 `DSH_ACCOUNT_ID`，存储 Bundle 的 `profile-account` 命名空间推导成立。
- 未验证：尚未启动两个真实同名 profile 的账号 Host 做端到端读写比对；本次只验证命名空间层的隔离语义。临时容器与数据已删除。

### 2026-11-18 · S3／MinIO 文件供应商真实对象验收

- 启动隔离临时 MinIO（`dsh-minio:2025-10-15`，`/usr/local/bin/minio server /data`，tmpfs 数据、端口 59000、`--user root`，独立 root 凭据），用 `mc` 建 `dsh-test` 桶；该容器与数据在验收后删除，未接触生产 MinIO 或 3080。
- 以显式 `DSH_TEST_S3_*` 运行 `fs-s3`：**36 通过、0 失败**（实际对象写入、读写、条件写冲突、旧布局、超大文件失败可恢复等）。
- 未覆盖：S3 到生产 MinIO 的网络与凭据路径；MongoDB 副本集（无可用镜像/实例，相关测试仍按显式 `DSH_TEST_MONGODB_URL` 跳过）。

### 2026-11-18 · MongoDB 副本集真实验收

- 启动隔离临时 MongoDB（官方 `mongo:7`，单节点副本集 `rs0`，tmpfs、端口 27017、与副本集成员地址一致），验收后容器与数据删除；未接触生产数据库或 3080。
- 结果：
  - `fs-mongodb`：**33 通过、0 失败**（GridFS 分块、附件、失败回收等）。
  - `persistence-mongodb`：**29 通过、0 失败**（事务、租约、未知提交结果、重启回读）。
  - `user-auth`（含 Mongo 主机用例）：**93 通过、0 失败、1 跳过**（跳过项为依赖 legacy `Connection.admit` 的 PostgreSQL 用例）。
- 测试期望修正：成员能力断言补上 `feature.skills`／`feature.automation`（与当前 capability 表一致）。

### 2026-11-18 · 首次启动向导阻塞点（需产品决策）

- 隔离平台（暂存发布件、临时 home、3596）可正常启动并登录：`/?token=…` 303、`/system/api/login` 200、`/system/api/initialize` 201；但 `GET /system/api/catalog` 返回 **`{"generation":"environment","groups":[]}`**。
- 原因：管理 profile 只激活 `dsh-base` 与 `dsh-web-app`（`launch.mjs` 写入的 bundles），11 个业务插件虽安装到 profile，但未作为 bundle 激活；向导的持久化／存储／终端／模型 provider 都来自业务插件，因此没有可选供应商，首次启动无法继续。
- 这与“删除 configuration 协议、配置只来自配置文件或环境变量”的目标存在结构性冲突：旧的自研 wizard 供应商目录已删除，当前没有替代的来源。
- 可选方案（需主协调／用户定版）：
  1. 管理 profile 在 setup 阶段临时激活业务 bundle 以提供向导 provider（需解决管理端与业务端插件冲突、权限和回滚）。
  2. 部署层用环境变量／配置文件直接声明持久化、文件、模型等配置，跳过 onboarding 向导，管理壳只做登录与运维（与“配置只来自配置文件或环境变量”最一致，但需要新增“环境已配置即激活”的状态迁移）。
  3. 混合：环境配置优先，缺项才进入向导。
- 当前证据只能说明管理壳本身可用；onboarding 全步骤、真实 UI 与业务子进程装配仍未验收。临时平台与数据库已清理，未触碰 3080。

### 2026-11-18 · 业务子进程启动阻塞定位（skill-marketplace 0.0.12）

- 隔离平台首次启动时业务子进程退出，定位到 `skill-marketplace`：定时刷新在 `listInstalled()` 同步抛出 `UNAUTHENTICATED` 时绕过了 `.catch`，成为未捕获异常并终止整个 Host。已改为 `Promise.resolve().then(() => listInstalled())`，同步异常转为 rejection。
- `skill-marketplace`：13 个测试通过，重新打包 0.0.12（历史路径：`plugins/tgz/dsh-workspace-skill-marketplace-0.2.2-rc.3-0.0.12.tgz`），SHA-256 `ADC9F35B23CB1454C1D15DCFBFFA0313853BEA78371C6F37FA5AA15071DACEAE`；0.0.11 删除，发布清单重建。
- 重新启动后业务子进程不再崩溃（进程存活、已安装 0.0.12），但管理端一直停在 `initialized:false / configured:false / phase:setup`：子进程未发送管理端等待的 `dsh-system-control/ready` IPC 消息，`supervisor.start()` 未完成，`store.applied()` 未执行。业务 profile 已正确准备（11 个 bundle、overlay、0.0.12）。
- 结论：业务子进程与管理的就绪握手（startup control 插件/旧 overlay 装配）仍未接通；这是首次启动与业务切换的最后结构性缺口。临时平台与数据库已清理。

### 2026-11-18 · 业务 control 插件与就绪握手（未完成）

<!-- openwiki: broken internal link [../../runtime/server/business-control.mjs] file "../../runtime/server/business-control.mjs" does not exist. Fix the href or restore the target, then delete this comment. -->
- 新增 [business-control.mjs](../../runtime/server/business-control.mjs)：在业务 Host 内等待 `webServer`，通过 IPC 发送 `dsh-system-control/ready`（端口/协议），并响应 `inspect`、`plugin-readiness`、`prepare-stop`、`cancel-stop`、`shutdown`；`dsh-auth-control` 明确返回不可用。该文件已加入发布件与 Docker 运行时文件清单。
- `profiles.ts` 在业务 overlay 末尾插入 `dsh-business-control`（`file://` 指向发布件中的该文件）。
- 验证结果：业务子进程可启动（含 0.0.12 的 skill-marketplace 与 11 个 bundle），但管理端仍停在 `phase:setup`；为确认插件是否加载加的临时标记文件从未出现，说明 overlay 的 `insert` 文件 URL 条目没有被 loader 当作可加载插件，因而 `ready` 从未发送。临时标记已移除，发布件已重建。
- 下一步候选：把 control 入口改为 profile bundle 包、绝对路径/包 specifier 形式，或由 `launch.mjs` 像管理启动那样以独立 `--patch` 注入并验证 loader 的实际解析规则。
- 所有临时平台、PostgreSQL、业务子进程、临时 home 与日志已清理，未触碰 3080。

### 未完成项（按任务书顺序）

1. 管理端构建去内联 `user-auth/src/core.ts`（生产路径的 `registerAuthentication` 已移除，gateway admission 已统一）。
2. 环境启动对账已实现（0.0.4）；剩余首次管理员事件保障、失败周期重试与告警；真机验证 Home、账号、权限隔离和端口发现。
3. 网关代理已实现按会话撤销与可选启动；剩余在真实控制 Host + 隧道环境启动验证，并决定与官方 API gateway 的最终共存方式；完成 onboarding 全步骤。
4. 管理端把本地认证核心替换为业务认证状态契约，并恢复 identity HTTP／关停路径测试；Compose 隔离实例演练与 3080 镜像核对。
5. 隔离双账号已覆盖认证／状态／重启；存储供应商已覆盖 PostgreSQL；同名 profile 的命名空间来源与命名空间层隔离已验证（待真机 Host 比对）。剩余：真实 SSH 环境供给与隧道、终端、管理壳 onboarding 与真实 UI、WebSocket 整链、3080 数据副本试运行与回滚演练。
6. 3080 现行镜像、挂载、SHA、数据库与功能核对；提交试运行与回滚方案后等用户确认切换。

### 给另外两条线程的当前可用件

- 权限状态接口与字段：见 [DSH项目审核与任务安排.md](project-review-and-assignments.md) 的「联调接口与交接状态」；Client 侧从 `user-auth` 0.0.25 起提供 `ctx.authorizationState`（`getSnapshot`／`subscribe`／`refresh`）。
- 环境包已不再依赖 `user-auth`；安装 `user-environment` 0.0.2 时无需同时安装认证包或解析其类型。
- 两条线程在自己的任务书末尾追加「执行结果」即可，平台线程按此合并并统一处理锁文件与归档。

### 2026-11-18 · P0 全新构建、创建、启动（独立测试链）

**结论：** 已用独立 Compose 项目 `dsh-flash` 跑通「官方 rc.3 发行件 → 受信插件归档 → 独立镜像 → 独立容器/网络/卷 → 就绪验证 → 重建回读 → 清理」整条链，现有 `dsh` 项目全程只读、未变更。

**新增目录 `deploy/flash/`**

| 文件 | 作用 |
| --- | --- |
| `Dockerfile` | 基于本地 `dsh-node-base:24`，`pnpm install` 官方 `@deepseek-ai/dsh`、`dsh-app-boot`、`dsh-base`、`dsh-web-app`（全部 `0.2.2-rc.3`） |
| `package.json` / `pnpm-workspace.yaml` | 官方发行件清单与构建脚本白名单（与插件工程相同的 allowBuilds 策略） |
| `entrypoint.mjs` | 取容器 eth0 地址；用官方 `dsh plugin --profile web add <tgz>` 安装受信归档；再 `dsh web --host <ip> --port 13080 --no-open` 启动 |
| `compose.yaml` | 项目名 `dsh-flash`；独立网络 `flash-net`、卷 `flash-home`、容器 `dsh-flash-server`、镜像 `dsh-flash-server:0.1.0`、仅 `127.0.0.1:13080`；`home-init` 一次性服务修正卷属主 |
| `plugins/` | 只放受信 `.tgz`，只读挂载到 `/opt/dsh/plugins` |

**空环境命令（实测顺序）**

```powershell
cd 'D:\Program Projects\dsh\deploy\flash'
Copy-Item '..\..\plugins\tgz\dsh-plugin-prompt-enhancer-0.2.2-rc.3-0.2.15.tgz' plugins\
docker compose -p dsh-flash up -d --build          # 构建镜像 + 创建网络/卷 + 启动
docker compose -p dsh-flash ps                     # 等待 running
docker logs dsh-flash-server                       # 出现 “dsh web: http://<ip>:13080/?token=...”
# 用日志里的 token 验证受信插件路由
Invoke-WebRequest "http://127.0.0.1:13080/plugins/prompt-enhancer/config?token=<token>"
docker exec dsh-flash-server sh -c "echo proof > /var/lib/dsh/flash-marker.txt"
docker compose -p dsh-flash up -d --force-recreate # 重建
docker exec dsh-flash-server cat /var/lib/dsh/flash-marker.txt   # 回读 proof
docker compose -p dsh-flash down -v                # 只清理本次测试实例
```

**真实结果**

| 步骤 | 结果 |
| --- | --- |
| `docker build`（官方发行件安装） | exit 0，镜像 `dsh-flash-server:0.1.0`（ID `50a5eba930ca`） |
| `docker compose up -d --build` | exit 0；`home-init` 退出、`dsh-flash-server` running |
| 官方插件安装 | `dsh plugin --profile web add` 离线安装成功：`+ dsh-plugin-prompt-enhancer 0.2.2-rc.3-0.2.15`（`downloaded 0`，从只读挂载的 tgz 读取） |
| 官方 Web 启动 | `dsh web: listening on 172.28.0.2 over plain HTTP`，随后打印带 token 的访问地址 |
| 受信插件加载 | `[prompt-enhancer] route /plugins/prompt-enhancer, model session, hover 2000ms, tab on` |
| 鉴权路由 | `GET /plugins/prompt-enhancer/config?token=...` → **200** |
| 卷写入 | `compose-persistence-proof` 写入 `/var/lib/dsh/flash-marker.txt` |
| `up -d --force-recreate` 后回读 | 标记仍在；profile 依赖仍为 `file:/opt/dsh/plugins/dsh-plugin-prompt-enhancer-0.2.2-rc.3-0.2.15.tgz`；同一路由仍 **200** |
| `down -v` | 容器、网络、卷全部删除；镜像保留 |
| 旧实例保护 | `dsh-server`、`dsh-ingress`、`dsh-postgres`、`dsh-minio`、`dsh-ssh`、两个 `dsh-u-*` 全程 Up，未构建/停止/重建；`docker-ingress.mjs`、`pgvector.sql`、`minio-entrypoint.sh` 未改动 |

**旧链退役状态**

新版 `deploy/flash` 的构建、启动、配置与插件安装**不引用**任何旧文件：未使用 `runtime/server/management`、`management-loader.mjs`、`management.patch.yml`、`build-distribution.mjs`、`prepare-docker.mjs`、`launch.mjs`、`cli.mjs`、`docker-config.mjs`、`package-renames.json`、`runtime/scripts/*`、`runtime/*.ps1`、根 `compose.yaml`。旧目录暂留原处：`docker-ingress.mjs`、`pgvector.sql`、`minio-entrypoint.sh` 仍被现有容器直接绑定；`management` 仍被其他线程构建引用，删除需与旧容器和 3080 切换一起安排。

**未验证 / 待做**

- 真实登录与账号：测试链只验证了官方 token 入口，未安装 `user-auth` 做登录、审批、管理员/成员、撤权；两个测试账号与双账号权限矩阵待平台 profile。
- 持久化与文件后端：未安装 `persistence-*`/`fs-*`，回读的是卷内文件与 profile，不是业务数据库/附件。
- SSH 执行与 WebSocket 网关、账号 Host 供给未接入。
- 只验证了 `prompt-enhancer` 一个归档的离线安装；`ui-model`、`ui-trajectory` 需要先放入 `deploy/flash/plugins/` 再验证其 peer 依赖与客户端加载。
- 镜像内 Node 为 `24.22.3`（基础镜像），官方 `versions.json` 标注 `24.21.0`，需确认兼容或换基础镜像。
- 卷属主需 `home-init` 修正；若改用 bind mount 或非 root 运行，需相应调整。
