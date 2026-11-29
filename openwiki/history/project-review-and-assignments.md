---
type: history
title: DSH 项目审核与任务安排
description: 保留阶段审核、任务分工、平台权限状态契约与联调交接记录。
tags: [history, review, authorization]
generated: { by: "codex", at: "2026-11-24T02:23:35.720Z" }
---

# DSH 项目审核与任务安排

> 历史记录。版本、任务分工与验收结果对应原记录时点，按[需求功能清单](../project/requirements.md)和当前源码核对现状。

审核日期为 2026-11-18。当前 Harness 工作树干净，11 个自研归档通过版本及静态归档检查。项目还未满足独立开发要求。两份归档仍依赖认证插件，模型插件的构建仍读取认证插件的产物，部分测试继续读取本地 Harness，企业入口也缺少新版官方发行件的完整装配。优先修复 MongoDB 持久化的配置错误、切断直接依赖，再验证账号工作区和 3080 集成。

## 审核对象和证据

| 对象 | 已核对的事实 |
| --- | --- |
| 官方 Harness 源码 | 本地 `HEAD` 为 `39163dd30f703a79079e2d2446545cff3c453738`，官方将 rc.3 同步回 master 的提交。工作树干净。官方 rc.3 发行标签对应 `38a6a5c`，后续以实际发行件为兼容验收依据。 [官方同步提交](https://github.com/deepseek-ai/deepseek-harness/commit/39163dd3) · [官方 rc.3 发行](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.3) |
| 插件工作区 | `plugins` 有独立 Git 元数据，目前没有首个提交。源文件和构建包实际在磁盘上。`plugins/tgz` 含 8 个基础包、3 个业务包，按归档内部包名核对无重复。11 个均声明兼容 DSH `0.2.2-rc.3`。 插件源码（`plugins/packages`） · 交付目录（`plugins/tgz`） |
| 官方 Windows 桌面版 | 主程序文件版本为 `0.2.2-rc.3`。桌面 profile 的清单登记了本项目的 `dsh-plugin-prompt-enhancer`，实际安装目录中的包版本为 `0.2.2-rc.3-0.2.13`。这是本机开发和验证环境。 |
| 现有 3080 | Docker 只读检查确认 `dsh-ingress` 发布 `127.0.0.1:3080`，`dsh-server` 使用独立的 Harness 发布卷，入口、PostgreSQL 和 MinIO 的项目挂载来自根目录 `runtime`。本次未核实生产正在加载的每个插件版本，也未用这套入口重跑业务验收。 |

静态检查通过的是包版本、资源和相对运行时导入。现有校验会略过裸模块 specifier，部分路径可以回退暂存归档，根级 `node --test` 当前实际运行 0 个测试。现有结果只能证明这批归档的静态检查通过。 [归档检查](../../plugins/scripts/check-packages.mjs#L78) · [归档路径解析](../../plugins/scripts/package-archive.mjs#L17) · [工作区测试入口](../../plugins/package.json#L17)

## 官方 Windows 版 DSH 的聊天记录

已从官方桌面版的本地存储按标题定位并只读解码三份会话。标题从 `%USERPROFILE%/.dsh/storages/session_projcache` 匹配，正文来自该桌面工作区对应的 `session.v4.jsonl.zstd`。原始消息留在本机，下面记录与项目有关的决定和历史验收陈述。

| 会话 | 本次纳入的决策和结果 |
| --- | --- |
| 2026.11.15 基础设施插件开发 | 用户要求 Linux 用户和 Home 按账号隔离、环境自动分配、按权限使用公共依赖。约定 `platform` 模式只负责环境管理，`host` 模式只注册 `env_describe`。用户最终明确公共业务实现归各插件所有，取消 `shared` 引用及自研 `file-storage-sdk` 方案，要求升级 rc.3 并逐包独立。 |
| 2026.11.16 提示词插件优化 | 用户明确模型从已有配置和状态读取，保留默认模型及思考程度选择，取消跨插件 import。改写和悬停建议保持作者第一人称，空输入框按 Tab 插入可编辑建议，保留 `NONE` 和可配置的建议字数上限。另一个任务将部署文件归回根目录 `runtime`，保留已运行容器。 |
| 2026.11.16 基础设施插件开发 | 用户确认 `user-environment` 为基础包，模型 UI 改名 `ui-model`，保留现有界面并使用 rc.3 的配置协议。该会话报告轨迹 `0.1.4` 已在隔离官方 profile 启动，模块请求返回 200，297 个单元／组件用例与 4 个分发检查通过。三个旧完整 Web 组合用例移至 `tests/legacy` 并停用。真实 GUI 的交互仍需验收。 |

现有交接文件记录的是 `terminal-execution` 和 `user-workspace-runtime` 仍存在的旧交付。最新源树已由 `user-environment` 接手相关职责，多个旧网关已移除，个人中心与用户管理部分并入 `user-auth`。接手以现场文件和本审查为准，原需求编号沿用。 [原交接记录](project-handoff.md) · [需求功能清单](../project/requirements.md) · [迁移笔记](../../plugins/HARNESS-DEPENDENCY.md)

## 独立开发和状态通信的验收口径

1. **Harness 及插件工程独立。** 插件通过已发布的官方 SDK、文档化导出和宿主扩展点接入。源码、构建脚本、类型解析、测试和部署均禁止读取 `harness` 工作树、它的 `lib`、`node_modules` 或硬编码盘符路径。纯净发行包用于安装和运行验收。
2. **每个插件拥有自己的实现。** 清单、lockfile、打包结果和源码都禁止引用兄弟插件，包括 `import type`、相对目录、TS alias、`workspace:`、`link:` 和构建时内联其他插件。可以共用插件工程的通用工具链与纯构建脚本。共用的领域行为由各插件内部实现。官方 npm SDK 依赖按同一宿主版本解析。
3. **同宿主通过 Cordis 的状态和事件传递数据。** 消费方只认版本化名称和最小字段，不引用发布者的类或类型文件，不读写对方的表、私有目录和可变对象。授权事件至少携带可信账号标识、授权版本及状态。权限以受信状态为准，事件用于触发更新。供应方尚未加载、进程重启、乱序和重复投递都要覆盖。账号、会话等仍由各自拥有者持久化，启动时用状态快照对账。
4. **明确进程边界。** 宿主内存只能在同一进程内共享。账号 Host、控制网关及浏览器之间沿用受鉴权的官方通道或平台进程间接口，只传必要身份、状态和事件。若要把所有应用消息限定在同一块内存，需改变独立 Host 的部署拓扑。先按既定进程隔离约束设计协议，任何跨进程信任由平台在入口核验。

## 11 个插件的配置与缺口

下表版本是 `0.2.2-rc.3-` 后面的插件版本。各链接指向当前 Bundle 或 Config，完整字段以文件为准。

| 插件和版本 | 当前配置和审核结论 |
| --- | --- |
| `persistence-postgres` `0.0.22` | `DSH_PERSISTENCE_BACKEND` 选 PostgreSQL，通过 `DSH_PERSISTENCE_POSTGRES_*` 设置 URL、Schema、命名空间和连接池。注册应用存储与会话持久化。需脱离旧仓库重跑测试，并和 MongoDB、文件供应商做组合验证。 [配置](../../plugins/packages/persistence-postgres/cordis.patch.yml) |
| `persistence-mongodb` `0.0.18` | 用 `DSH_PERSISTENCE_MONGODB_*` 提供连接、数据库和命名空间，但生成选择器错误地使用文件后端变量。对交付归档的实际表达式用假环境复验，只有 MongoDB 持久化 URL 会停用自身，只有 MongoDB 文件 URL 反而启用，显式将 `s3` 选为持久化也被接受。**P0 修复项**。 [生成脚本](../../plugins/packages/persistence-mongodb/scripts/build.mjs#L94) · [配置](../../plugins/packages/persistence-mongodb/cordis.patch.yml) |
| `fs-postgres` `0.0.22` | `DSH_FILES_BACKEND` 选 PostgreSQL，`DSH_FILES_POSTGRES_*` 配置连接、Schema、工作目录、命名空间与同步。这三个文件包都会按旧 `DSH_TERMINAL_SSH_HOST` 关闭项目文件提供方及本地 `fs-sandbox`，附件按独立行启用。旧 SSH 插件已删除，必须由最终拓扑明确谁提供项目文件。 [配置](../../plugins/packages/fs-postgres/cordis.patch.yml#L27) |
| `fs-mongodb` `0.0.18` | `DSH_FILES_MONGODB_*` 配置连接、数据库、GridFS 分块、命名空间与同步，有同样的 SSH 切换条件。应针对项目文件与附件分别核验挂载和读写。 [配置](../../plugins/packages/fs-mongodb/cordis.patch.yml#L29) |
| `fs-s3` `0.0.19` | `DSH_FILES_S3_*` 配置桶、区域、Endpoint、路径风格、前缀和命名空间，有同样的 SSH 切换条件。S3 与 MinIO 需分别核对配置路径和跨账号权限。 [配置](../../plugins/packages/fs-s3/cordis.patch.yml#L32) |
| `user-auth` `0.0.24` | `DSH_AUTH_PUBLIC_ORIGIN` 启用网关模式。持久化、注册、会话时限和限流由 `DSH_AUTH_*` 配置。保留按 `DSH_SYSTEM_CHILD` 进入旧认证模式的分支，依赖官方 rc.3 缺少的 `registerAuthentication`。单独挂载 `/auth` 也只证明认证端点存在，业务入口需独立核验授权。 [配置](../../plugins/packages/user-auth/cordis.patch.yml#L4) · [认证分支](../../plugins/packages/user-auth/src/index.ts#L423) |
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/linux-backend.ts#L59] file "../../plugins/packages/user-environment/src/linux-backend.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/tunnels.ts#L27] file "../../plugins/packages/user-environment/src/tunnels.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
| `user-environment` `0.0.1` | 默认 Bundle 只加载 `host` 模式，由 `DSH_ENVIRONMENT_*` 提供账号元信息并注册 `env_describe`。`platform` 模式的 Linux 供给、隧道、HTTP／WebSocket 代理没有接入现行装配，文档引用的 `runtime/server/gateway.mjs` 已删除。现有 Linux 供给在服务启动后即写入 `ready`，没有填隧道所需的 `hostPort`，也未证明账号 Host 真正就绪。归档还依赖 `user-auth`。 **P0 修复项**。 [配置](../../plugins/packages/user-environment/cordis.patch.yml) · [Linux 供给](../../plugins/packages/user-environment/src/linux-backend.ts#L59) · [隧道](../../plugins/packages/user-environment/src/tunnels.ts#L27) |
| `ui-model` `0.0.25` | Bundle 关闭官方模型管理 UI，注册自研 UI。`managementOrigin` 默认为 `http://127.0.0.1:3080`。独立 UI 消费官方设置与模型接口，企业全站模型管理仍需要 `/system/api`、权限与部署接线。构建把类型映射到 `user-auth/lib`，旧表单测试也读取 Harness 工作树。 **P0 解耦项**。 [配置](../../plugins/packages/ui-model/cordis.patch.yml) · [默认 origin](../../plugins/packages/ui-model/src/index.ts#L5) · [构建](../../plugins/packages/ui-model/scripts/build.mjs#L52) |
<!-- openwiki: broken internal link [../../plugins/packages/skill-marketplace/src/runtime.ts#L19] file "../../plugins/packages/skill-marketplace/src/runtime.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
| `skill-marketplace` `0.0.10` | Bundle 同时声明平台与账号端组件。已在本包解析 `SKILL.md`，源码支持个人全局和项目多选。发布归档依赖 `user-auth`。平台等待 `persistenceRuntime`、`personalStorageTransport`，账号端等待 `serverStorageRuntime`，当前插件树未见这些旧传输服务的提供方。旧加载统计还依赖归因字段，需用官方运行时核对。 **企业接入前必须修复**。 [配置](../../plugins/packages/skill-marketplace/cordis.patch.yml) · [平台端](../../plugins/packages/skill-marketplace/src/index.ts#L31) · [账号端](../../plugins/packages/skill-marketplace/src/runtime.ts#L19) |
| `ui-trajectory` `0.1.4` | Bundle 用自研轨迹替换官方轨迹，服务默认每会话最多保留 1000 条工具结果。已移出旧构建依赖，需验收官方 GUI 中的加载、实时轨迹、历史、权限、分块和卸载恢复。模型与轨迹均含旧 rc.1 的移植文件及许可，后续升级需对照所用公开接口和移植基线。 [配置](../../plugins/packages/ui-trajectory/cordis.patch.yml) · [轨迹服务](../../plugins/packages/ui-trajectory/src/index.ts#L32) |
| `prompt-enhancer` `0.2.13` | 通过官方 `webServer`、`llm` 和模型状态工作。模型、思考程度和指令可配置。默认悬停建议及 Tab 启用，建议限 160 字，允许带最近 6 条会话文本。当前路由按请求提供的 `sessionId` 查会话，已有同源校验，企业入口还要验证当前账号对会话的权限。附件参数传入的是数量提示。Tab、悬停依赖宿主 DOM 标记，要用 Windows 官方界面验收。 [配置](../../plugins/packages/prompt-enhancer/cordis.patch.yml) · [默认值](../../plugins/packages/prompt-enhancer/src/index.ts#L59) · [会话与附件处理](../../plugins/packages/prompt-enhancer/src/routes.ts#L247) |

## 会阻塞交付的问题

1. **源树和归档的直接依赖残留。** `user-environment`、`skill-marketplace` 清单依赖 `@dsh-workspace/user-auth`，lockfile 实际 `link:../user-auth`，两份已发布归档仍携带转写后的 semver 依赖。`ui-model` 构建还读兄弟包的类型文件。要从源码、清单、锁文件和归档同时移除。 [环境包清单](../../plugins/packages/user-environment/package.json#L36) · [商店包清单](../../plugins/packages/skill-marketplace/package.json#L74) · [锁文件](../../plugins/pnpm-lock.yaml) · [模型构建](../../plugins/packages/ui-model/scripts/build.mjs#L52)
<!-- openwiki: broken internal link [../../runtime/server.ps1#L13] file "../../runtime/server.ps1" does not exist. Fix the href or restore the target, then delete this comment. -->
<!-- openwiki: broken internal link [../../runtime/server/docker-catalog.mjs#L51] file "../../runtime/server/docker-catalog.mjs" does not exist. Fix the href or restore the target, then delete this comment. -->
2. **洁净环境下的测试和装配存在旧入口。** `dsh-runtime.mjs` 仍从本地 Harness 绑定官方模块。`postgres-credential.mjs` 还会尝试读取旧本机 DSH 凭据文件，测试应显式注入临时服务参数。平台启动脚本要求当前干净树不存在的 `harness/apps/cli/lib/bin.js`，发布镜像目录查找旧 `dsh-product`，管理构建直接内联 `user-auth` 源码。当前运行的 3080 使用已有发布件，不能由它推断当前仓库可从零构建。 [测试模块解析](../../plugins/scripts/dsh-runtime.mjs#L5) · 旧测试配置探测（历史路径：`plugins/scripts/postgres-credential.mjs#L6`） · [启动脚本](../../runtime/server.ps1#L13) · [镜像装配](../../runtime/server/docker-catalog.mjs#L51) · 管理构建（历史路径：`runtime/server/management/scripts/build.mjs#L21`）
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/plugin.ts#L120] file "../../plugins/packages/user-environment/src/plugin.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/gateway-session.ts#L27] file "../../plugins/packages/user-environment/src/gateway-session.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
<!-- openwiki: broken internal link [../../plugins/packages/user-environment/src/proxy.ts#L135] file "../../plugins/packages/user-environment/src/proxy.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
3. **账号、环境和流量接线缺失。** 新版需要对账账号状态并明确就绪后的路由，不能只等待账号创建事件。现有代理的凭据转换仅用于 HTTP，WebSocket 转发路径另行处理，且会话解析未贯穿授权版本与会话期限。每次请求和升级应走同一租户授权，注销及撤权能关闭已有连接。账号供给还需检查实际 Home、Host 端口、身份注入、探活、失败恢复和重启后重新分配。 [环境注册](../../plugins/packages/user-environment/src/plugin.ts#L120) · [授权会话解析](../../plugins/packages/user-environment/src/gateway-session.ts#L27) · [代理](../../plugins/packages/user-environment/src/proxy.ts#L135)
4. **两项产品口径需要主协调者定版。** 历史对话确认按 Linux 用户分配 Home，新代码在执行机启动每账号 DSH Host，SSH 主要承载隧道。旧交接要求平台保留 DSH Host，仅项目执行走 SSH。最新提供的协作规则仍写 Desktop 本机执行，旧交接则写三端统一 SSH。另有历史聊天提出只保留一名管理员，协作规则仍允许授权管理员并保护最后一位。两处都影响部署和权限测试。任务可先处理独立打包、状态契约和供应商选择，整站联调前由主协调者按两项最终决定收敛实现与文档。 [协作规则](../../AGENTS.md) · [旧交接](project-handoff.md) · [当前环境设计](../../plugins/packages/user-environment/README.md)

## 可直接分派的任务

| 优先级与建议负责人 | 范围与交付 | 完成标准和前置关系 |
| --- | --- | --- |
| P0 · 11.15 基础设施会话 | 拥有五个 `persistence-*`、`fs-*` 包。修正 MongoDB 持久化的选择器，统一两类的配置优先级，移除以旧插件环境变量代替文件服务就绪判断的做法。 | 以成品 Bundle 跑 MongoDB 持久化单装、文件单装、显式非法值、混装换序、缺依赖与无配置。再测真实会话、文件、附件、重启和隔离。项目文件服务归属由执行拓扑任务确定。 |
| P0 · 11.16 基础设施会话 | 拥有 `user-environment`、`user-auth`。先与主协调者确认 Host、项目执行机和客户端的部署位置。解除包依赖，按约定的状态契约实现启动对账、账号供给、端口发现、公共依赖复用、会话凭据和撤权。 | 两账号按批准状态分配，在进程重启后恢复，自有 Home 可用且互不可见。验证平台源码、配置与凭据的隔离。对接方用独立网关契约，认证与环境包分别可构建、可测。 |
| P0 · 主协调／发布 | 负责插件工程通用测试脚本及根目录 `runtime`、Compose、分发清单。把官方安装件、受信归档、配置、新镜像和服务入口串成可从空环境执行的部署链。新版退出旧 `management`、旧向导和旧接口。允许重写编排，保护现有 Docker 容器及其挂载源。 | 先在无 Harness 工作树的目录构建验包，再用独立 Compose project 实际构建、创建、启动和重建，验证数据回读及真实功能。提供实际命令、归档摘要、旧链退出和现有容器前后的核对结果。本阶段以独立验收结束。 [完整执行顺序](2026-11-16-infrastructure-development.md) |
| P1 · 11.16 提示词会话 | 独占 `prompt-enhancer`。保留作者第一人称的两段默认指令、字数参数、`NONE`、模型及思考选项、Tab 插入。接上授权或在独立账号 Host 验证会话访问，核定是否默认携带历史及开启悬停。 | 在官方 Windows 版单装验证两个默认值、保存的自定义覆盖、Tab、悬停、空建议及卸载。企业环境另测跨账号请求无法读会话、限流有效以及附件的实际处理方式。 |
| P1 · 业务插件维护者 | 按包独占 `skill-marketplace`、`ui-model`、`ui-trajectory`，可多人分别接手。商店移除其他插件依赖，迁移已删除的传输服务，保留个人全局与指定项目。模型消费官方状态，补管理 origin、全站授权并移除旧测试和类型引用。轨迹补独立 GUI 验收。 | 各包先单装跑核心功能，再企业组合。商店平台和当前账号端都就绪才显示运行中，并验证实际加载、附件、统计及停用。模型验证改动在授权端一致可见，轨迹验证实时结果和卸载恢复。组合验收等待 P0 通过。 |

三条会话都可用本文件领取任务。主协调者维护状态契约、公共工具链与最终交付。同一个包只由一条会话写入，接手者回报包名、版本、SHA、真实测试结果与未验证项。先为 `plugins` 建立可复核的版本记录，纳入应交付的源文件、配置示例和归档。归档按包名保留唯一版本。审核仅生成本文档，聊天正文及凭据留在本机。

## 联调接口与交接状态

本节是「2026.11.15 基础设施插件开发」「2026.11.16 提示词插件优化」两条线程与平台线程联调时共同遵守的权限状态接口。接口先冻结，平台线程按此实现；消费者先按此编码，不再各自解析认证数据。字段变更必须由平台线程在本节追加版本说明，其他线程不得自行扩展。

### 1. 状态从哪读

权限状态只有一个可信来源：`user-auth` 服务端按当前真实会话计算。消费者不 import `user-auth` 的包、源码、类型、`lib`、表或目录，也不读取其他账号的数据。可用入口分三层：

| 层 | 入口 | 用途 | 约束 |
| --- | --- | --- | --- |
| 浏览器／Client | `GET /auth/state/v1/me` | 当前登录会话的角色、审核、启用、授权版本与能力 | 仅同源 Cookie 会话；未登录 401，未批准／禁用 403，认证未就绪 503 |
| 浏览器／Client | `GET /auth/features/v1/me` | 功能目录、当前账号 grants、是否管理员、同一份 `state` | 同左；功能目录未注册时 503 `FEATURE_POLICY_UNAVAILABLE` |
| Host 进程 | Cordis 服务 `userAuth`（按名称调用，不 import） | 服务端按 `userId` 校验能力、读取账号公开信息、读取本 Host 归属账号 | 只用于服务端；浏览器传来的 role／capability 一律不采信 |

浏览器侧统一快照由 `user-auth` 的 Client 插件提供（**本节定义、平台线程实现**），服务名固定为 `authorizationState`：

```ts
interface AuthorizationSnapshot {
  ready: boolean                 // 首次读取完成前、断线、注销、失效后为 false
  scope: 'session'               // 只覆盖当前连接所属账号，不暴露账号标识
  revision: number               // = state.version，用于丢弃乱序旧快照
  state: {
    role: 'admin' | 'member'
    approval: 'pending' | 'approved' | 'rejected'
    enabled: boolean
    version: number
    capabilities: string[]       // 服务端派生；pending／rejected／disabled 时为 []
  }
  grants: string[]               // 功能目录中当前账号实际可用的 feature id；未批准为 []
  administrator: boolean         // 仅表示 role === 'admin'，不替代逐项能力检查
}

ctx.authorizationState: {
  getSnapshot(): AuthorizationSnapshot | undefined   // 未就绪时 undefined 或 ready:false
  subscribe(listener: () => void): () => void        // 只在自己的字段变化时重渲染
  refresh(): Promise<void>                           // 失效缓存并重新请求两个端点
}
```

Host 侧最小契约（消费者在包内声明同形本地类型，按名称取 `ctx.userAuth`）：

```ts
ctx.userAuth: {
  hostUserId?: string
  getUser(userId: string): { id, username, displayName, role, approval, enabled, version } | undefined
  authorizeUser(userId: string, capability: string):
    { user: { id, username, displayName }, authorization: { role, approval, enabled, version, capabilities } } | undefined
  resolveSessionId(sessionId: string): { session, authorization } | undefined
}
```

跨插件事件（按名称订阅，不做类型 import）：

| 事件 | 载荷 | 使用方式 |
| --- | --- | --- |
| `user-auth/account-changed` | `{ userId, authorizationVersion, reason, actorId? }` | 只用于触发刷新；收到本账号或环境账号的变化后重新读取可信状态，旧能力立即作废 |
| `user-auth/session-revoked` | `sessionId` | 关闭该登录会话已建立的代理连接、SSE 与 WebSocket |
| `user-auth/registered` | 公开账号 | 触发账号环境分配；分配必须幂等，启动和重连从状态快照对账 |

### 2. 字段与判定

- `state.capabilities` 是唯一授权依据；`role` 只用于展示和默认入口，不单独放行。管理员功能至少检查对应 capability，不能只看 `administrator: true`。
- `state.version` 是授权版本，账号角色、审核、启用状态、个人配置重置等持久变更后递增。缓存快照必须带版本；revision 小于当前值的响应直接丢弃。
- 快照只含可序列化的权限值，不含 Cookie、Token、密码材料、凭据、平台磁盘路径、其他账号列表。
- 未就绪、401、403、503、网络错误统一按“未知”处理：管理员入口隐藏、直达页拒绝、原始 API／Remote 拒绝、已加载的敏感内容清理。禁止回退到个人版规则，除非部署显式配置为企业个人混合模式。
- 浏览器禁用 `localStorage` 保存权限；只保存在当前连接内存，`connection/reset`、注销、断线、窗口重新聚焦时重新拉取。

### 3. 管理员与普通成员分别能做什么

| 能力 | 管理员（`admin` + `approved` + `enabled`） | 普通成员（`member` + `approved` + `enabled`） | 未批准／拒绝／禁用 |
| --- | --- | --- | --- |
| `system.self.access` | 有 | 有 | 无（端点 403） |
| `feature.skills` | 有 | 有 | 无 |
| `feature.automation` | 有 | 有 | 无 |
| `feature.settings` | 有 | 无 | 无 |
| `feature.users` / `feature.plugins` / `feature.agents` / `feature.trajectory` | 有 | 无 | 无 |
| `platform.settings.read` / `platform.settings.write`（全站模型、密钥、平台配置） | 有 | 无 | 无 |
| `platform.users.read` / `platform.users.manage`（用户管理） | 有 | 无 | 无 |

具体到本批插件：

- `ui-model`：全站供应商／密钥与默认模型配置按 `platform.settings.write` 判定；成员只读取授权模型目录、为当前会话选择模型与思考程度。管理页、直达路由、HTTP／Remote、已打开连接分别检查，不依赖前端角色字段。
- `ui-trajectory`：按 `feature.trajectory` 决定侧栏与主页面；历史、实时、图片和 `toolResults/watch` 还须叠加当前会话的访问权。失去功能或会话权限时停止已打开的流并清理已载入内容。
- `prompt-enhancer`：按 `feature.settings`／当前会话权限开放；后端收到请求后先校验真实会话与目标会话归属，再读取历史或调用模型。
- `skill-marketplace`：浏览、安装、发布分开判定；平台发布要求管理员能力，成员个人安装要求 `feature.skills` 与工作区就绪；任何写入在真正提交前重新校验授权版本。
- 存储五包与 `user-environment`：不做用户级功能授权，只按可信账号派生命名空间／Home；跨账号读写一律拒绝。

### 4. 撤权时怎么失效

1. 服务端是最终判定：每个受保护请求、每次 WebSocket／SSE 升级、每次 Remote 写入、每次安装队列提交，都按当前会话重新解析账号、`authorizationVersion`、目标资源归属；不信任连接建立时的旧快照。
2. 持久变更（改角色、撤销批准、禁用、重置、删除）提交后账号 `version` 递增并撤销受影响登录会话；旧 `authorizationVersion` 的会话在服务端立即失效（401／403）。`/auth/features/v1/me` 对未批准账号返回 403，`state` 端点的能力集为空。
3. 撤销事件：`user-auth/session-revoked` 通知网关关闭对应连接；`user-auth/account-changed` 通知 Host 侧重新对账。已建立的 SSE、WebSocket、模型流和工具结果流必须被服务端主动关闭，客户端同时清理。
4. 客户端收到 401／403／503、revision 变化或 `dsh:identity-changed` 时：置 `ready:false`，中止进行中的管理员请求，移除管理员导航与页面，清空已加载的账号列表／模型密钥表单／轨迹页内容，再按新状态重新判定。普通成员原有的合法功能不因他人撤权而中断。
5. 环境与代理：账号失去批准或启用后，其执行环境不再分配新会话；已有隧道与代理连接按会话撤销关闭，Home 与命名空间保留供审计，不做跨账号回收。

### 5. 联调前置与交接约定

- 平台线程提供：官方 rc.3 独立 profile、两个测试账号（管理员／已批准成员）与一个未批准账号、临时 `DSH_HOME`、固定归档版本和配置入口；不触碰现有 3080，切换前单独确认。
- 消费者线程把「执行结果」追加到各自任务文件末尾，至少包含：包名、版本、SHA-256、真实执行的命令与结果、覆盖的状态（管理员／成员／未批准／未就绪／运行中撤权）、未验证项。共享锁文件、公共工具链与最终归档唯一性由平台线程统一处理。
- 当前实现状态：两个状态端点、`userAuth` Host 服务与三个事件已存在且按本节冻结；Client 侧 `authorizationState` 已在 `user-auth 0.0.27` 实现（功能目录 503 时降级为仅状态快照）；`user-environment 0.0.5` 已提供可选网关代理、启动对账、端口发现与 ready 判定、按登录会话撤销连接。剩余：真实控制 Host＋隧道下的整链启用、业务子进程接入官方 API gateway 的最终形态，以及双账号之外的文件/终端/SSH 端到端验收。
