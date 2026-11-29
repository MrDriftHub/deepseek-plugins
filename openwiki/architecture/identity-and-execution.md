---
type: architecture
title: 账号、个人 Host 与执行隔离
description: 追踪企业账号到 Linux 用户、个人 Host 和网关的控制链路，并区分权限、存储命名空间与实际部署隔离。
tags: [identity, authorization, isolation, execution, gateway]
verified:
  - by: openwiki/0.9.0
    at: 2026-11-23T08:34:24.715Z
sources:
  - id: openwiki-source-b08c617d468070f0a312f16f
    resource: repo://plugins/packages/prompt-enhancer/src/central.ts
  - id: openwiki-source-d7da2b87b7f16ece0c9876d2
    resource: repo://plugins/packages/prompt-enhancer/src/routes.ts
  - id: openwiki-source-52eb436260dd2acd81a33f0d
    resource: repo://plugins/packages/skill-marketplace/src/central-http.ts
  - id: openwiki-source-aeb56b456675b4b0aeeb7ba6
    resource: repo://plugins/packages/ui-model/src/global-model-settings.ts
  - id: openwiki-source-d73c75b6a67997ec8b37c7b0
    resource: repo://plugins/packages/user-auth/src/config.ts
  - id: openwiki-source-9f7cc9075f3124e5181a894c
    resource: repo://plugins/packages/user-auth/src/core.ts
  - id: openwiki-source-abeaab5143bd6b6fb1012a3e
    resource: repo://plugins/packages/user-auth/src/index.ts
  - id: openwiki-source-de054e42dcaa5d98e9360681
    resource: repo://plugins/packages/user-environment/README.md
  - id: openwiki-source-c4cfa46c5413c4d1ad6132a0
    resource: repo://plugins/packages/user-environment/src/central-storage-http.ts
  - id: openwiki-source-475f9a26461f0a69717583b2
    resource: repo://plugins/packages/user-environment/src/central-storage.ts
  - id: openwiki-source-cf754a57ad9d13ad22c8361a
    resource: repo://plugins/packages/user-environment/src/gateway.ts
  - id: openwiki-source-c1152ce63c7bcf3854b7afec
    resource: repo://plugins/packages/user-environment/src/host-authentication.ts
  - id: openwiki-source-bfad65748e077d05ca34a895
    resource: repo://plugins/packages/user-environment/src/host-bundles.ts
  - id: openwiki-source-f35ea4d91ef54983cc5f0d10
    resource: repo://plugins/packages/user-environment/src/plan.ts
  - id: openwiki-source-8aad120d7fde17ce7326c7c4
    resource: repo://plugins/packages/user-environment/src/plugin.ts
  - id: openwiki-source-0a5a546fc68ed08196b970e9
    resource: repo://plugins/packages/user-environment/src/private-host.ts
  - id: openwiki-source-75460509f09774b753af38d1
    resource: repo://plugins/packages/user-environment/src/workspace-skills.ts
  - id: openwiki-source-ed911ef67b21c468a8a88b12
    resource: repo://runtime/server/business-control.mjs
  - id: openwiki-source-fb80be7df1057133f27e80c6
    resource: repo://runtime/server/docker/local-ssh.Dockerfile
  - id: openwiki-source-3f4c2586eaa822b4ba137b16
    resource: repo://runtime/server/gateway/src/server/central-browser-graph.ts
  - id: openwiki-source-5ff2ede248b31a45c3d5bcc1
    resource: repo://runtime/server/gateway/src/server/index.ts
  - id: openwiki-source-8b38a7453685a9d962dc0092
    resource: repo://runtime/server/gateway/src/server/managed-plugin-bundles.ts
  - id: openwiki-source-facd33dacfdfb8bd83e666ff
    resource: repo://runtime/server/gateway/src/server/profiles.ts
generated: { by: "codex", at: "2026-11-24T02:23:35.720Z" }
---

# 账号、个人 Host 与执行隔离

## 身份与权限从哪里来

`user-auth` 维护企业账号、密码校验、会话和角色。`core.ts` 的 `authority()` 只给已批准且未禁用的账号派生能力；成员获得个人系统、技能商店和自动化任务能力，管理员增加平台管理能力。运行时的 `owner` 与平台管理员是不同的身份层。

修改账号时，`commitAccount()` 增加授权版本、保存账号并移除该账号的旧会话，然后通知下游。`assertAdministratorSurvives()` 阻止移除最后一位有效管理员。核对相关变更时从 `user-auth/tests/core.test.mjs` 和 `revocation.test.mjs` 查找对应行为，不能只看页面按钮是否隐藏。

新注册立即启用为普通成员是需求清单 R04 的产品要求。插件 `config.ts` 中 `registrationApproval` 默认为 `auto`，`index.ts` 的 `/auth/register` 据此传入 `approved`；配置为 `review` 时传入 `pending`。底层 `register(input, approval)` 的参数默认仍为 `pending`，显式传入 `approved` 时才通知下游批准事件。因此不能由底层默认值推断线上注册结果，也不能用根 README 的“全部账号须审核”替代新的验收口径。

## 个人执行环境如何隔离

`user-environment` 将合法账号 UUID 哈希为稳定的 `u_<12 hex>` Linux 用户名，再由配置计算 home 和 UID。组授权排除 `root`、`sudo`、`docker` 等高权限组；额外组和 sudo 命令必须属于部署允许列表。

`plan.ts` 生成具体的账号、文件和 systemd 操作计划。个人 Host 单元使用用户自身的 Unix 身份，将其 home 同时用作工作目录和 `HOME`，配置只读系统、私有临时目录及可写 home，并可设置内存、CPU 和任务数限额。这是代码生成的运行约束，实际执行机还需要落实系统能力、目录所有权、配额和服务权限。

账号事件由 `orchestrator.ts` 串行处理：创建或启用触发准备环境，禁用触发停止与锁定，删除触发归档。具体失败恢复、归档保留期限和隧道重建应沿 backend、store、runner 与相关测试继续追踪。

## 请求如何到达 Host

`routeGateway()` 为 HTTP 与 WebSocket 升级共用准入决策：未认证返回 401，禁用或归档环境拒绝访问，缺失、未就绪或失败的环境返回 503。只有环境为 `ready` 且端口已知才返回个人 Host 的代理目标，默认指向回环地址。功能能力与进入本人 Host 的准入分别处理。

持久化插件负责业务和会话，文件插件负责项目文件及附件；选择 PostgreSQL、MongoDB 或 S3 本身不会创建终端，也不会建立完整租户隔离。安全边界还包含服务端身份映射、每账号 Host、存储作用域以及执行机的操作系统权限。

## 中央插件服务与工作区执行

企业 Web 的平台插件在中央 `system-business` profile 安装、加载和管理版本。中央安装器依据标准 Bundle 清单处理归档。第三方包、官方可选包及平台浏览器组件都走中央发布。个人 Host 以固定官方 Web 执行清单启动，并提供会话、项目文件、终端和任务执行接口。账号仍保有自己的数据和执行边界。

提示词优化的改写和建议使用中央保存的模型与凭据。浏览器只提交当前已授权会话的模型选择和有限文本。设置写入需要管理员权限。中央确认插件已加载后，通过现有插件事件连接发布其界面版本，并按当前登录权限下发轨迹、技能商店和管理员插件的界面资源。

技能商店在中央管理技能 ZIP、目录与安装回执。安装时，网关绑定当前账号和工作区，个人 Host 只通过固定执行接口将文件写入该账号或所选项目的技能目录。轨迹界面由中央发布，通过当前账号的工作区接口读会话和工具结果。

会话记录、工作区元数据和聊天附件由中央选定的存储供应商持久化。SSH Host 使用账号专属的存储接口凭据。中央服务核对该凭据和当前账号权限，为会话与工作区元数据限定账号范围，并以持久化的归属记录校验附件访问。同一 PostgreSQL schema 可承载多个账号的数据。执行机上的工作区文件和终端仍按个人 Linux 账号隔离。旧记录保存在原存储，需单独迁移到中央后才会出现在当前会话和附件视图。 [迁移与验收](../project/requirements.md#插件中央化迁移)

第三方或官方可选插件需要向个人 Agent 注册工具或读取进程内会话时，通过相应的授权执行接口接入。

<!-- openwiki: broken internal link [../../runtime/server/gateway/src/server/index.ts] file "../../runtime/server/gateway/src/server/index.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
<!-- openwiki: broken internal link [../../runtime/server/docker/local-ssh.Dockerfile] file "../../runtime/server/docker/local-ssh.Dockerfile" does not exist. Fix the href or restore the target, then delete this comment. -->
工作区 Office 预览使用当前账号的会话和文件路径。网关把请求转发给个人 SSH Host，由该 Host 的官方 Office 引擎读取已授权的项目文件并返回预览。执行机镜像为转换提供常用西文字体和中日韩字体。用现有 Debian 的官方引擎验证了缺少字体时转换失败，加入临时字体后 Word、PowerPoint 和 Excel 测试文件可以生成 PDF。聊天附件的中央存储沿用独立接口。 [工作区路由](../../runtime/server/gateway/src/server/index.ts) · [Debian 执行镜像](../../runtime/server/docker/local-ssh.Dockerfile)

## 当前边界与待验收项

需求清单 R03、R07、R08 描述了企业客户端通过服务器 SSH 环境执行、个人 Host 常驻及断线后任务继续运行的目标。根协作规则和旧 README 中仍有 Desktop 本地执行代理的描述，实施桌面方案时须核对最新需求及真实客户端实现，不能把两种执行位置同时当成已验收事实。

源码、组件测试与已发布 3080 环境可能处于不同版本。正式验收需覆盖账号隔离、HTTP/WebSocket、撤权、重连和执行位置，见[部署与验收](../operations/development-and-deployment.md)；插件交付见[插件开发流程](../workflows/plugin-delivery.md)。
