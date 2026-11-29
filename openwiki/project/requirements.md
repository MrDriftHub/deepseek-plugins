---
type: requirements
title: DSH 需求功能清单
description: 记录官方基线、企业产品需求、兼容性、交付归档和逐项验收口径。
tags: [requirements, acceptance, compatibility]
generated: { by: "codex", at: "2026-11-24T08:26:28.237Z" }
verified:
  - by: openwiki/0.9.0
    at: 2026-11-24T08:26:28.237Z
sources:
  - id: openwiki-source-8037e2358a2c4f9b2c722a11
    resource: repo://AGENTS.md
  - id: openwiki-source-5fec1be9ac19d1d57cd82eb5
    resource: repo://plugins/packages/fs-postgres/src/account-attachments.ts
  - id: openwiki-source-860cd053eee0c386c90880da
    resource: repo://plugins/packages/persistence-postgres/tests/composition.test.mjs
  - id: openwiki-source-b08c617d468070f0a312f16f
    resource: repo://plugins/packages/prompt-enhancer/src/central.ts
  - id: openwiki-source-2e15dedd5dae86b87ede2948
    resource: repo://plugins/packages/prompt-enhancer/src/client/index.ts
  - id: openwiki-source-b8a7fdb2063cb32b1f453551
    resource: repo://plugins/packages/prompt-enhancer/src/client/SettingsPage.tsx
  - id: openwiki-source-857cfcb181e44ea0b126f803
    resource: repo://plugins/packages/prompt-enhancer/src/index.ts
  - id: openwiki-source-d7da2b87b7f16ece0c9876d2
    resource: repo://plugins/packages/prompt-enhancer/src/routes.ts
  - id: openwiki-source-52eb436260dd2acd81a33f0d
    resource: repo://plugins/packages/skill-marketplace/src/central-http.ts
  - id: openwiki-source-9a0f2a7a4d54adcb53ec1ba9
    resource: repo://plugins/packages/skill-marketplace/src/central-skills.ts
  - id: openwiki-source-15dea77a4b860441b900d6f1
    resource: repo://plugins/packages/skill-marketplace/src/client/Page.tsx
  - id: openwiki-source-515738f3772b239e52d8d453
    resource: repo://plugins/packages/ui-model/src/client/ModelLoadState.tsx
  - id: openwiki-source-8aeeba1297bfad61997bce89
    resource: repo://plugins/packages/ui-model/src/index.ts
  - id: openwiki-source-1cc676c240dc710733a1cd00
    resource: repo://plugins/packages/ui-model/src/native-models.ts
  - id: openwiki-source-347e3c5d7caf0761c2580bd3
    resource: repo://plugins/packages/ui-plugin-manager/archive.js
  - id: openwiki-source-395f4ba35039231f379b53e5
    resource: repo://plugins/packages/ui-plugin-manager/native.js
  - id: openwiki-source-3feb695c5a92e4dedcb4ba05
    resource: repo://plugins/packages/ui-plugin-manager/src/client/official/PluginInstallMenu.css
  - id: openwiki-source-f0cdd23a3832e794d08da525
    resource: repo://plugins/packages/ui-plugin-manager/src/client/official/PluginManagerPage.tsx
  - id: openwiki-source-fd91e1def8aa1bd76bc2de61
    resource: repo://plugins/packages/ui-plugin-manager/src/client/official/PluginsPanelAction.tsx
  - id: openwiki-source-9e2825f2892aa589d0a945cd
    resource: repo://plugins/packages/ui-plugin-manager/src/client/transport.ts
  - id: openwiki-source-a63569d49ca23ddd046a40d0
    resource: repo://plugins/packages/ui-plugin-manager/src/client/upload.tsx
  - id: openwiki-source-c0deaeafab94e232d6d1ac19
    resource: repo://plugins/packages/ui-plugin-manager/tests/client/upload.spec.tsx
  - id: openwiki-source-a37ab558d42394f8770e9b60
    resource: repo://plugins/packages/ui-plugin-manager/tests/native-hot-archives.mjs
  - id: openwiki-source-ed4f789188bc172e9436b9ce
    resource: repo://plugins/packages/ui-trajectory/src/client/TrajectoryPage.tsx
  - id: openwiki-source-2d7b6b12baf4db7e841ecc37
    resource: repo://plugins/packages/user-auth/cordis.patch.yml
  - id: openwiki-source-3759f3b1ef351070191e4a66
    resource: repo://plugins/packages/user-auth/public/auth.js
  - id: openwiki-source-402df7d6dd266c5db0acad7c
    resource: repo://plugins/packages/user-auth/src/client/account/AccountSettings.tsx
  - id: openwiki-source-b418d715e4682ea9c34ea0c3
    resource: repo://plugins/packages/user-auth/src/client/index.ts
  - id: openwiki-source-ad16c743085c69f1c01e22c5
    resource: repo://plugins/packages/user-auth/src/client/management/Page.tsx
  - id: openwiki-source-9f7cc9075f3124e5181a894c
    resource: repo://plugins/packages/user-auth/src/core.ts
  - id: openwiki-source-abeaab5143bd6b6fb1012a3e
    resource: repo://plugins/packages/user-auth/src/index.ts
  - id: openwiki-source-363c5c8e08c6d3c87d966098
    resource: repo://plugins/packages/user-auth/src/native-access.ts
  - id: openwiki-source-500f21f8bd4738f33dd39400
    resource: repo://plugins/packages/user-auth/src/native-connection.ts
  - id: openwiki-source-3aeb27999d9d84d02929a8a0
    resource: repo://plugins/packages/user-auth/src/native-webserver.ts
  - id: openwiki-source-ad02689640dd494066d407ba
    resource: repo://plugins/packages/user-auth/tests/management-core.test.mjs
  - id: openwiki-source-26725cbf7770282d7a205a04
    resource: repo://plugins/packages/user-auth/tests/native-plugin-routes.test.mjs
  - id: openwiki-source-6d34e342cd4e40609dcf3088
    resource: repo://plugins/packages/user-auth/tests/native-settings.test.mjs
  - id: openwiki-source-a5dce2818cf6a21ebf614790
    resource: repo://plugins/packages/user-auth/tests/page.test.mjs
  - id: openwiki-source-15898601bfbed909e1c00173
    resource: repo://plugins/packages/user-auth/tests/profile.test.mjs
  - id: openwiki-source-8d6a4295d411554b039bea91
    resource: repo://plugins/packages/user-environment/cordis.patch.yml
  - id: openwiki-source-ef491be8b214986b13047fcc
    resource: repo://plugins/packages/user-environment/src/account-approvals.ts
  - id: openwiki-source-951d74eee88da03dad0fb506
    resource: repo://plugins/packages/user-environment/src/central-execution.ts
  - id: openwiki-source-7ed65818b2392866dce64bf3
    resource: repo://plugins/packages/user-environment/src/central-session-controller.ts
  - id: openwiki-source-593ad8bea58975c9b8d14fbc
    resource: repo://plugins/packages/user-environment/src/central-session-state.ts
  - id: openwiki-source-31a354756926753e8eabeaa2
    resource: repo://plugins/packages/user-environment/src/session-recovery.ts
  - id: openwiki-source-aaf41d0a60766ee61e5a32fe
    resource: repo://plugins/packages/user-environment/tests/account-approvals.test.mjs
  - id: openwiki-source-178b1c2c79cdaf9115fd5201
    resource: repo://plugins/packages/user-environment/tests/central-execution.test.mjs
  - id: openwiki-source-99271b8712f0b926d412f6fa
    resource: repo://plugins/packages/user-environment/tests/central-session-restore.test.mjs
  - id: openwiki-source-78aaddc64b808c284c3fc5c8
    resource: repo://plugins/README.md
  - id: openwiki-source-b92a67890f14c72ba169c240
    resource: repo://plugins/scripts/check-packages.mjs
---

# DSH 需求功能清单

## 当前重整顺序

2026-11-23 确认。以下顺序优先于本页旧版交付顺序。旧 `runtime/` 的实现和验收记录仅供追溯。

1. **先更新各插件。** 以最新实际需求重新划分职责。账号认证与授权、工作区和 SSH 执行、模型、存储、插件管理等由各责任插件提供能力。企业功能所需的配置、权限和协作通过声明的依赖和公开接口接入。每个交付包在干净的官方 DSH Profile 中安装、配置并验证实际功能。通用插件在原版 DSH 中独立使用，企业插件按其声明的服务能力组合验收。参见 [插件安装后即可提供能力](plugin-development-rules.md#插件安装后即可提供能力)。
2. **插件全部更新并验证后，直接删除 `runtime/`。** 删除范围为仓库内自建运行时及其旧开发状态。开发阶段无需保留或迁移该目录下的旧缓存、Profile 和测试数据，也无需为旧启动链保留兼容分支。正式数据库、文件存储及执行机上的用户数据属于独立的数据边界。
3. **删除完成后，再讨论启动与部署。** 启动范围先限定为本地项目启动和 Docker 启动。官方 DSH 已有 Client 与 Host 的分工。项目是否需要单独部署前端和后端、如何连接及发布，留到这一步讨论。

当前工作区已移除 `runtime/` 和旧 `13081` 开发入口所依赖的状态。旧 `3080` 的专用容器、数据卷、数据库和运行状态备份已清理。本地启动、Docker 启动及前后端部署仍待单独确认。插件验收以实际归档版本和下文列出的验证范围为准。

## 当前全量核心需求

以下是重整后的目标和验收口径。下文的旧版实现、隔离测试结果和历史任务状态用于追溯。

当前优先更新与验收 `plugins/packages` 中有源码的 12 个自研插件。数据库查询和技能管理作为现有第三方归档登记。技能商店 `skill-marketplace` 属于自研范围。

本轮 UI 验收覆盖自研插件可维护的界面，包括认证及用户管理、模型、插件管理、轨迹、技能商店和提示词优化。官方界面及官方插件样式由上游维护。R13 的原生输入区精确布局和短标签保留为上游参考。

开发阶段按全新项目验收，使用当前官方 DSH 基线、当前插件版本及空白测试数据。旧数据迁移和旧版兼容不纳入当前开发或验收。 [全新项目开发基线](plugin-development-rules.md#全新项目开发基线)

| 范围 | 当前需求 |
| --- | --- |
| Harness 与插件解耦 | 原版 DSH 独立安装、启动和升级，自研插件通过官方公开扩展点独立交付。Harness 与插件之间、插件与插件之间，只通过有版本和作用域的公开状态契约传递协作数据。能力所有者通过授权入口执行操作并发布结果状态。禁止依赖对方的私有实现或私有存储。按[插件开发规则](plugin-development-rules.md#2-harness-与插件独立协作只通过公开状态)验收原版启动、插件独立装卸和状态失效行为。 |
| 官方基线和独立交付 | 保持官方源码及发行文件零改动。各责任插件独立构建、测试和打包，使用官方 Profile、Bundle、公开扩展点及 `cordis.patch.yml`。通用插件在干净的官方 Web 或桌面端安装、配置后即可使用，企业插件声明所需的公开服务能力。交付包统一为 `dsh-plugin-<功能名>`，按包名只保留一个当前归档。旧 Docker 可用于参考界面与交互。 |
| 中央插件与个人执行 | 企业版基础包、官方可选包、自研包和第三方包在中央统一安装、运行、配置、启停和升级。各端使用中央发布的界面资源和服务接口。个人 Host 承担账号级工作区、终端、代码和任务执行，通过授权接口使用中央能力。全局插件变更保持现有工作区连接。 |
| 登录、注册与用户管理 | 保留自研登录注册风格。部署管理员从部署配置读取，无需在用户库中创建管理员记录。取消网页登录前的首次初始化和登录后的中转配置页。新注册普通成员立即可登录，成功提示记住密码。用户管理继续提供状态、角色、重置密码及配置等操作，保护最后一个有效管理员。个人 Host 失败时保留表单并用 Toast 提示，再次通过认证应真正恢复原 Host，保持已有账号的工作区、会话和文件。 |
| 权限与侧栏 | 平台管理权限控制平台设置、用户管理、插件管理及轨迹等管理入口，服务端同步校验。侧栏上方「更多」收纳管理员入口。Web 与 Desktop 共用左下角「设置」入口和快捷键。管理员通过用户管理的单一「设置」权限授予成员访问个人设置，平台配置继续逐项校验管理员权限。普通成员保有原生聊天、工作区、插件使用、自动化和技能商店能力。撤权及时收回操作及相关连接。 |
| Linux 目录与执行身份 | 仅部署管理员使用执行机已有的 Linux `root`，home 为 `/root`，默认工作区为 `/root/default`，Host 与终端具备该执行机内的完整 root 权限。普通账号及后来被授予平台管理员角色的账号继续使用独立非 root Linux 身份，路径为 `/home/{用户ID}`，默认工作区为 `/home/{用户ID}/default`。用户 ID 是固定平台 UUID。只自动建立一个默认工作区，取消自动嵌套的 `deepseek-harness/default-workspace`，保留用户主动建工作区与官方内部状态。重启或重试保持同一账号目录，任何账号归档和清理均不删除系统 `/root`。 |
| 会话、文件与模型 | 账号、会话、工作区元数据和平台配置使用中央数据库。聊天附件走中央选定文件适配器。按账号及资源授权，个人 Host 不直连 PostgreSQL；Linux 项目工作区在执行机的持久化 home。自研模型界面、模型目录、供应商 Key 和推理由中央负责。首次配置或换 Key 时不重启个人 Host，设置里的内置插件和插件管理读取同一中央清单。 |
| 插件管理与热更新 | 独立基础插件保留官方插件管理的列表、详情、内置项和实验项，移除「让 Agent 创建插件」。管理员可以通过页面和侧栏三点用 npm 安装或上传归档，保留原生支持的安装来源。上传支持选择、拖放和粘贴，按钮写「安装」，成功自动关闭并提示。安装、换版和启停通过中央应用，验证实际加载，失败恢复上一可用版本。升级后避免同一插件重复显示，页面刷新不触发重复安装。 |
| 其他插件与界面 | 提示词优化保留输入框星标，使用中央模型。轨迹读真实会话和工具记录，仅管理员可见和操作。技能商店覆盖搜索、ZIP 与图标上传、说明预览、安装统计和持久化，按账号全局或指定项目安装。保留原生输入区、工作区、Agent 模式、Token 统计及插件注册的使用入口。实验开关启用后验证对应功能实际可用，例如自动授权审查出现在会话权限选项里。 |
| 界面回归与反馈 | 登录注册、用户管理、自研模型页和插件管理沿用确认的风格。验收「更多」的整行高亮和菜单项 1px 间距、三点子菜单的定位、上传弹窗样式以及插件页滚动时的头部层叠。错误、警告、通知和操作结果用 Toast，保留当前页面和表单。 |
| 交付与延期项目 | 先逐包重整并验收，全部通过后删除 `runtime/` 及其旧开发状态。再讨论本地项目和 Docker 两种启动、应用部署方式及可访问地址的就绪输出。原版 DSH 已有 Client 与 Host 分工，是否分开部署届时决定。企业 Windows 桌面交付、Android 和 iOS 独立客户端保留在产品路线中。Office 预览和可选入场动画单独处理。 |

重整验收覆盖干净官方 Profile 安装、管理员及普通成员的真实浏览器操作、两个账号的 PostgreSQL 会话与附件隔离和重启回读、真实 SSH 身份与目录、插件安装与热更新、失败恢复，以及换模型 Key 时原工作区连接保持。旧 `3080` 与本地 `13081` 的专用状态按已确认的清理范围处理。验证使用独立临时 Profile、测试账号和隔离存储。每次验收只关闭该次启动的实例。

运行验收使用官方 npm `0.2.2-rc.3`。官方发行标签 `dsh-v0.2.2-rc.3` 指向 `38a6a5c965aa`。本地 `harness` 用于只读参考，处于官方同步 rc.3 回主分支的 `39163dd30f70`，工作树干净。自研代码位于 `plugins/packages`（12 个包），通过官方 Profile、Cordis Bundle、前端插槽和公开服务接口交付。公开能力以实际发行物为准。 [官方发行](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.3) · [官方同步提交](https://github.com/deepseek-ai/deepseek-harness/commit/39163dd30f703a79079e2d2446545cff3c453738)

使用官方 Windows CLI 和全新 Profile 验证纯原版 DSH 独立启动。启动器直接输出就绪地址，原版认证后返回 Web 页面。该 Profile 只装配官方基础和 Web Bundle。测试进程和临时 Profile 已清理。

## 基线与源码改动边界

| 核对项 | 当前事实 |
| --- | --- |
| `harness` 提交 | `39163dd30f703a79079e2d2446545cff3c453738`（rc.3 合入 master） |
| `harness` 工作树 | 干净，0 个改动文件 |
| `harness` 构建产物 | 无 `node_modules`、无 `lib` |
| 自研源码位置 | `plugins/packages`（12 个包） |
| 包版本 | 12 个包统一为 `0.2.2-rc.3-<x.y.z>` |
| 已交付归档 | 12 个自研归档和 2 个现有第三方归档，名称统一为 `dsh-plugin-*` |

结论：本清单以“官方源码零改动”为前提。旧工作树里直接改官方源码的做法不再作为交付物，每一项改动都必须在插件内或部署层重新实现。旧工作树已重置为官方源码，历史差异无法再用 `git diff` 追溯，**本清单的需求条目与包清单就是唯一记录**。

## 插件终态

| 动作 | 包 |
| --- | --- |
| 保留 | `user-auth`、`user-environment`、`persistence-postgres`、`persistence-mongodb`、`fs-postgres`、`fs-mongodb`、`fs-s3`、`ui-model`、`skill-marketplace`、`ui-trajectory`、`prompt-enhancer` |
| 从 `user-auth` 独立为基础插件 | `ui-plugin-manager`（平台插件管理界面） |
| 删除并并入 `user-auth` | `user-management`、`user-personal-center`（界面与控制器已迁入，`user-auth` 升到 `0.0.24`） |
| 删除并由 `user-environment` 取代 | `terminal-execution`、`user-workspace-runtime`、`user-session-gateway`、`user-agent-gateway`、`user-jobs-local-gateway`、`user-schedule-gateway` |

## 功能与验收口径

| 编号 | 需求与验收 | 实现方向 |
| --- | --- | --- |
| R01 | Web 与 Desktop 共用一个官方版本。统一入口、固定工具链、独立开发和产品装配。核对包名、版本、SHA 和实际加载结果。新建或更新插件时，在 `plugins/tgz` 按包名保留一个最终构建包。 | 用独立项目、官方 profile/bundle 和 `.tgz` 装配。 |
| R02 | Web 与 Desktop 共用企业服务的账号、会话、项目文件、附件和模型。覆盖登录、HTTP、WebSocket 重连和重启回读。 | 原版 Web 提供中央会话和连接，`user-auth` 校验用户身份，`user-environment` 为授权会话提供对应的 SSH 作用域。正式部署地址和企业桌面接入方式留到后续阶段。 |
| R03 | 企业桌面端提供可直接安装的 Windows 安装包。首次打开可填写并保存企业服务地址，通过同一账号访问 Web 已有的会话、工作区和文件，项目终端和代码执行走服务端指定的 SSH。 | 核对官方公开接入方式。需要自研时，在官方工作树外实现独立桌面客户端并复用现有 Web。 |
| R04 | 注册区分账号和显示名。新账号默认立即启用为普通成员，注册成功提示记住密码，登录后可进入独立工作区。管理员可处理历史待审核账号、禁用、调整角色和重置密码，保护最后一名管理员。密码重置撤销目标账号的旧登录并保留工作区、会话和文件。部署管理员使用环境变量，账号和会话驻留内存。部署管理员、注册及重设密码默认接受 6 至 128 个字符，可用纯数字或纯字母。注册账号可自助改密和退出。 | `user-auth` 提供认证、用户管理页和账号操作。`user-environment` 按账号事件建号、停用或归档。部署管理员复用固定的工作区标识。 |
| R05 | 平台管理员权限与运行时 `owner` 分开。按角色和账号状态控制明确的管理入口及操作，普通成员照常使用原生聊天、工作区、已启用插件、技能商店和自动化任务。撤销角色或禁用账号立即使旧授权失效。 | 服务端派生能力清单。业务操作按账号和资源校验，执行按 Linux 身份隔离。 |
| R06 | 工作区左下角直接打开原生设置。设置的通用区提供退出登录和普通账号改密操作。撤权后旧弹窗及快捷键失效。基础设施由部署环境配置。 | `user-auth` 为管理员保留原版设置和账号操作插槽。获授权成员通过同一侧栏位置打开官方弹窗组件，复用账号操作。 |
| R07 | 普通账号使用各自非 root Linux 用户、`/home/{用户ID}` 和 `/home/{用户ID}/default`。授予平台管理员角色不改变 Linux 身份。部署管理员使用已有的 Linux `root`、`/root` 和 `/root/default`。普通账号删除后的 home 归档保留 30 天，系统 `/root` 不参与清理。 | 后续更新由 `user-environment` 准备目录并注册默认工作区，部署管理员由 `user-auth` 的可信身份识别。旧开发目录无需迁移，已有正式工作区单独处理。 |
| R08 | 客户端关闭或网络中断后，中央会话和已提交任务可继续运行。重新登录后可恢复同一会话；执行资源须满足该账号及工作区的授权。 | 中央 Agent 和自动化服务维护任务，`user-environment` 提供账号 SSH 执行和旧会话恢复。 |
| R09 | PostgreSQL/MongoDB 保存业务、账号与会话事件。PostgreSQL、GridFS 或 S3/MinIO 保存文件、附件及生成物。按账号及资源隔离，验收当前版本的正常读写和重启回读。 | 所选存储供应商在中央运行。个人 Host 的会话、工作区元数据和聊天附件通过按账号授权的中央接口访问。 |
| R10 | 持久化、存储、认证和 SSH 由部署配置提供。启用的后端校验连接和配置，失败需提供可定位的错误。 | 各责任插件在中央官方 Profile 读取自己的配置。项目文件和任务执行由 `user-environment` 绑定到授权账号的 SSH 作用域。 |
| R11 | 独立轨迹页读取真实会话及工具轨迹，仅管理员可用；普通成员不可见，撤权或降级后旧连接关闭。 | `ui-trajectory` 使用官方 `sidebar.panellist`、`uiSession.whenAccess` 和会话事件。 |
| R12 | 企业版所有插件都由中央服务全局安装和运行，管理员统一管理版本、配置、启停和卸载。各端按授权使用同一份插件，与账号和工作区的隔离边界独立。技能商店对所有已批准账号可用，支持 ZIP 与图标上传、搜索、技能卡片、点击标题预览渲染后的 `SKILL.md`、安装统计和持久化。技能安装范围仅个人全局或指定项目，互斥；切到全局清空并禁用项目选择，项目可多选。 | `ui-plugin-manager` 提供管理员入口。官方中央 Web Profile 管理插件、加载 Bundle 并发布插件界面。技能安装通过授权的账号 SSH 作用域执行。见 [插件中央化迁移](#插件中央化迁移)。 |
| R13 | 上游参考。输入框内显示工作区和 Agent 模式，四个模式使用简短标签。模型左侧显示 Token 圆环，展开有上下文占用、用量、速度和轮次明细。 | 原生控件的样式和布局随官方版本。企业插件通过官方公开插槽提供自身操作，验收现有交互与权限。 |
| R14 | 侧栏上方的「更多」收纳管理员专用的插件管理和用户管理。自动化任务保留在主导航。插件项右侧的三点与插件页工具栏都提供第三方安装和构建包上传。生产隐藏「让 Agent 创建插件」。 | 管理员入口使用官方 `sidebar.panellist.actions` 插槽。服务端继续校验管理权限。 |
| R15 | Docker 默认用预构建运行环境镜像创建独立容器，镜像和容器均命名为 `deepseek-harness`，默认入口为 3080。官方发行包、管理端、Web 资源与基础插件从宿主机应用目录只读加载。更换兼容的应用或插件版本后启动原容器，核对账号、会话和工作区回读。 | 平台状态保存在独立数据卷，部署配置统一指定数据库、文件存储和独立 SSH 执行机。首次使用 `docker run` 创建容器，此后在 Docker Desktop 顶层启停。 |
| R16 | 可选入场动画，支持深浅主题、窄窗口和试听。历史状态为暂缓。 | 作为可选 UI 插件或外部入场页独立交付。 |
| R17 | 企业内部分发 Android、iOS 可安装 App。手机负责交互、认证、文件选择、审批、进度和结果，Agent、模型、任务和文件处理在服务器。 | 客户端复用企业服务端受认证的 API。本轮暂缓。 |
| R18 | 插件独立构建与交付。每个插件只依赖官方 npm 包与自身源码，不读取 `harness` 的源码、类型或 `node_modules`；插件之间不共享源码，公共代码在各包内自行实现；仅安装 `plugins` 依赖即可完成 check、test、build、pack；每个插件在 `plugins/tgz` 只保留一个当前归档。 | 官方子包按 `0.2.2-rc.3` 声明；构建与测试工具在 `plugins` 工程内。 |
| R19 | 发布版提供服务端部署包、可访问的 Web、可安装的桌面端，以及后续可安装的移动端。接收方凭交付包和说明完成部署、安装和使用，无需准备源码构建环境。 | 客户端通过企业地址使用统一的账号、业务接口和 SSH 执行配置。按下面的交付顺序和验收条件发布。 |

## 插件中央化迁移

现行 Profile 由原版 DSH 装配。中央 Agent 保有会话和全局插件，账号对应的 SSH 作用域负责项目文件、终端和工具执行。模型提供方及其凭据保存在中央选定的数据库。设置里的插件清单使用官方 `pluginInventory/list`，由认证插件校验管理员权限。 [中央执行](../../plugins/packages/user-environment/src/central-execution.ts) · [账号授权](../../plugins/packages/user-auth/src/native-access.ts) · [模型配置](../../plugins/packages/ui-model/src/index.ts)

提示词优化沿用输入框星标，通过中央 `llm` 服务生成建议和改写。原版浏览器已验证中央启停时星标无需刷新即可更新，原草稿保留。独立原版桌面端已验证归档可安装并出现输入框操作。 [提示词优化](../../plugins/packages/prompt-enhancer/src/index.ts)

技能商店在中央校验归档和账号归属，通过已授权的 SSH 作用域写入该账号的技能目录，记录安装和会话调用。隔离验证覆盖普通成员安装、技能调用及不同账号隔离。轨迹通过原版接口读取会话数据，平台管理员也受会话归属约束。 [技能安装](../../plugins/packages/skill-marketplace/src/central-http.ts) · [技能加载与使用记录](../../plugins/packages/skill-marketplace/src/central-skills.ts)

管理插件 `0.0.9` 已在原版 DSH 上通过独立 Chromium 验证。管理员从侧栏三点选包，安装成功自动关窗并显示 Toast。粘贴事件触发换版，拖放故障包触发回滚，页面未重载。管理权限、结果状态和回滚版本另有服务测试。 [中央管理接口](../../plugins/packages/ui-plugin-manager/native.js) · [热更新集成测试](../../plugins/packages/ui-plugin-manager/tests/native-hot-archives.mjs)

管理插件 `0.0.10` 在原版 Linux DSH 上通过真实浏览器上传验收。管理员从侧栏「更多」的插件三点菜单打开上传，在独立 Chrome 中选包，点击「安装」后收到原版服务的热应用结果。弹窗自动关闭，显示「插件已安装」，已安装插件的只读接口立即可用。同版验证了在线换版及失败回滚。桌面视口滚动后顶栏仍贴齐内容区顶部，整行高亮无断层，两级菜单项间距均为 1px。窄视口会把子菜单移到下方。 [浏览器上传实现](../../plugins/packages/ui-plugin-manager/src/client/upload.tsx) · [归档校验与回滚](../../plugins/packages/ui-plugin-manager/archive.js)

管理插件 `0.0.11` 补齐原版安装阶段、终端输出和清单更新。中央管理插件只向发起作业的登录会话发送进度和经脱敏的诊断，其他有权限的管理员只收到清单更新通知。归档安装或回滚完成后合并发出清单通知。两位管理员使用独立 Chrome 会话验收第三方安装入口。发起人在实际安装结束前看到原版安装阶段和命令输出，另一人无需刷新就看到新插件。Windows 原版管理服务测试覆盖拒绝非管理员、撤权断流、升级和失败回滚。 [中央事件处理](../../plugins/packages/ui-plugin-manager/native.js) · [客户端订阅](../../plugins/packages/ui-plugin-manager/src/client/transport.ts) · [原版 HTTP 测试](../../plugins/packages/ui-plugin-manager/tests/native-hot-archives.mjs)

同一 `0.0.11` 归档在独立 Chrome 和全新原版 Profile 验收构建包上传。管理员从侧栏「更多」打开上传，实际选取测试 `.tgz` 并点击「安装」，服务端返回已应用，弹窗自动关闭并显示「插件已安装」，测试插件立即可用。粘贴和拖放用浏览器模拟事件核对选包状态。直接上传对话框显示提交忙状态，详细安装阶段和命令输出由上文的第三方安装路径验收。 [构建包上传](../../plugins/packages/ui-plugin-manager/src/client/upload.tsx)

同一管理归档实测通过独立 npm 仓库、HTTP 构建包下载地址和固定提交的 Git 仓库安装。三个测试插件分别在中央热生效，清单各只出现一条，普通成员能读取各插件的测试接口。符合 npm 仓库路径形状的归档 URL 按原版 pnpm 行为需要仓库元数据。测试包和 Git 仓库均为隔离夹具。 [中央安装入口](../../plugins/packages/ui-plugin-manager/native.js)

会话归属和附件由中央存储校验。隔离测试使用两个账号、独立 PostgreSQL schema 和真实 SSH，核对会话、附件及工作区文件的授权。更换全局模型 Key 时，已有连接继续使用新 Key 推理。SSH 失败时仍可读取中央保存的数据，恢复后同一旧会话可重试并读取原文件。推理测试使用隔离模拟上游。 [会话归属](../../plugins/packages/user-environment/src/central-session-state.ts) · [附件授权](../../plugins/packages/fs-postgres/src/account-attachments.ts) · [会话恢复](../../plugins/packages/user-environment/src/session-recovery.ts)

五个当前存储包在空白 PostgreSQL、MongoDB 副本集和 MinIO 上复验，共 180 项通过。覆盖会话持久化、二进制及附件读写、租约和账号隔离。归档组合测试用发布包核对持久化与文件供应商可独立选择。测试容器已关闭。 [归档组合测试](../../plugins/packages/persistence-postgres/tests/composition.test.mjs) · [插件分发说明](../../plugins/README.md#分发和数据)

在全新原版 DSH `0.2.2-rc.3` Profile 按包内 Bundle 装配当前 PostgreSQL 持久化 `0.0.27`、文件存储 `0.0.29`、认证 `0.0.54`、用户环境 `0.0.33` 和模型 `0.0.34`。两个新注册成员首次使用时分别创建 `/home/{用户ID}/default`，重复准备复用原目录，部署管理员使用 `/root/default`。两人均能写入和回读各自的会话及附件，跨账号读写被拒绝。更换测试模型供应商 Key 后，两个已有会话继续提交消息。重启后从 PostgreSQL 读回会话与原附件，并以同一 SSH 身份继续执行。复验还覆盖官方自动授权审查的允许、拒绝和会话所属账号审批。使用原版的 HTTP、WebSocket 和 SSH 接口验收，临时服务、数据库与专用网络已清理。 [会话恢复](../../plugins/packages/user-environment/src/session-recovery.ts) · [附件授权](../../plugins/packages/fs-postgres/src/account-attachments.ts) · [模型配置](../../plugins/packages/ui-model/src/index.ts)

R11 在原版 DSH 上复验认证 `0.0.54`、用户环境 `0.0.33` 和轨迹 `0.1.8`。管理员通过原生连接读取本人会话中的真实 SSH 工具结果。普通成员订阅和跨账号读取均被拒绝。降权关闭已打开的轨迹连接，重新登录后仍无法订阅。此次验收覆盖实时数据与权限。 [实时轨迹权限](../../plugins/packages/user-auth/src/native-access.ts)

原版 DSH 联测通过管理入口在线启用官方自动审查，在原会话向普通成员提供「自动审查」。审查使用隔离测试模型。批准后命令以当前账号的 Linux 身份经 SSH 执行，人工审批只投递给会话所有者。「拒绝」不写入测试文件，「允许一次」执行成功且不能重复提交同一决定。 [权限目录](../../plugins/packages/user-auth/src/native-access.ts) · [审批接口](../../plugins/packages/user-environment/src/account-approvals.ts)

认证插件从 `0.0.51` 起复用原版监听器，对标准插件路由执行中央账号准入。该版本和原始数据库插件 `0.8.27`、技能管理插件 `0.6.3` 在隔离 Profile 组合安装，普通成员登录后两个只读列表均可访问，未登录请求由认证层拒绝。`0.0.52` 保留这条准入机制并通过回归验证。插件自己的业务权限和数据作用域由插件所有者负责。 [账号入口](../../plugins/packages/user-auth/src/native-webserver.ts) · [账号准入测试](../../plugins/packages/user-auth/tests/native-plugin-routes.test.mjs)

同一认证包补齐了管理员打开原版设置所需的读取权限。写入仅对持有平台设置写权限的管理员开放，并复用官方 Config 的已发布命名空间和脱敏约束。普通成员读取全局设置时被拒绝。 [设置权限与范围](../../plugins/packages/user-auth/src/native-access.ts) · [原版设置测试](../../plugins/packages/user-auth/tests/native-settings.test.mjs)

认证 `0.0.54` 增加管理页「功能权限」下的单一「设置」授权。角色与授权按同一个账号版本保存，账号重新登录后取得新权限。原版 DSH 独立 Chrome 验收了成员默认隐藏入口、授权重登显示唯一入口、个人设置仅提供改密和退出、普通成员读取全局配置被拒绝，以及撤权后原弹窗立即关闭。管理员继续使用原版完整设置。授权事件只通知当前会话重新读取状态。 [账号授权](../../plugins/packages/user-auth/src/core.ts) · [设置入口](../../plugins/packages/user-auth/src/client/account/AccountSettings.tsx) · [会话失效测试](../../plugins/packages/user-auth/tests/profile.test.mjs)

认证 `0.0.53` 的登录、注册和改密失败保留当前表单，可直接重试。成功、取消或离开时清理密码草稿。真实 Chrome 通过原版服务验证登录失败、重复注册、修改账号后注册成功，以及「注册成功，请记住密码」提示。改密草稿保留由客户端组件测试验证。 [表单处理](../../plugins/packages/user-auth/public/auth.js) · [账号表单](../../plugins/packages/user-auth/src/client/account/AccountSettings.tsx)

认证 `0.0.53` 与用户环境 `0.0.32` 在企业 Profile 恢复原版 Agent 预设列表和本人空白会话切换。企业装配停用用来改造 Harness 本身的 Creator 预设。中央执行拦截原版插件管理、插件市场和 Cordis 管理查询工具，管理员仍通过原有授权界面管理平台。原版 DSH 实测成员在同一空白会话切换到极简，保留会话和工作区标识，持久化选择后仍以该成员身份经 SSH 执行。PTC 和极简在浏览器中继续随原版开发工具设置显示。 [预设授权](../../plugins/packages/user-auth/src/native-access.ts) · [中央工具约束](../../plugins/packages/user-environment/src/central-execution.ts)

普通成员在原版 DSH 的独立 Chrome 中重新打开已写入 PostgreSQL 的会话，显示上下文占用、累计与单轮 Token 用量、输出速度及轮次。模型数据来自隔离测试上游。原版上下文圆环显示在输入框下方，累计用量和速度等分别从各自的控件展开。 [会话权限](../../plugins/packages/user-auth/src/native-access.ts)

用户环境 `0.0.33` 对已持久化的企业会话在 Agent 启动前核验账号执行绑定。未绑定的会话启动由原版生命周期回滚。同一个账号仍使用现有恢复入口重新建立 SSH 作用域。原版 DSH 重启后实测可读回同一成员的会话历史和原附件，并恢复到同一个 SSH 身份及工作目录。未绑定拒绝和无关会话正常启动另经组件测试验证。 [会话启动校验](../../plugins/packages/user-environment/src/central-session-controller.ts) · [恢复测试](../../plugins/packages/user-environment/tests/central-session-restore.test.mjs)

R08 用认证 `0.0.54`、用户环境 `0.0.33` 和独立 Chrome 复验已提交任务。唯一成员页面关闭后，真实 SSH 命令在原账号和工作目录继续执行。该成员重新登录接回同一会话，工具仅执行一次，完成结果到达页面并写入 PostgreSQL。另一账号尝试订阅被拒绝。此验收的中央服务进程始终在线。 [登录连接生命周期](../../plugins/packages/user-auth/src/native-connection.ts) · [会话恢复](../../plugins/packages/user-environment/src/session-recovery.ts)

独立 Chromium 安装了插件管理 `0.0.10`、模型 `0.0.34` 和技能商店 `0.0.18`，用模拟响应验证操作反馈。普通 npm 安装失败回到原输入并用 Toast 提示，按 Enter 可用相同安装来源重试。技能发布和安装请求失败保留选包或安装范围，再试成功后关闭原弹层。管理员模型设置保存失败时，密钥仍在表单的内存草稿，重试提交相同配置并显示成功 Toast。 [插件安装状态](../../plugins/packages/ui-plugin-manager/src/client/official/manager-store.ts) · [模型设置](../../plugins/packages/ui-model/src/settings-client.tsx) · [技能发布](../../plugins/packages/skill-marketplace/src/client/UploadDialog.tsx)

联合验收使用原版 DSH `0.2.2-rc.3` 的官方 CLI 安装 9 个实际交付归档。认证 `0.0.52`、用户环境 `0.0.31`、插件管理 `0.0.10`、模型 `0.0.34`、技能商店 `0.0.18`、两项 PostgreSQL 插件和两个原始第三方插件一起加载。已验证已登录成员可以使用第三方插件的只读列表，两个账号的附件不会相互暴露，成员可经 SSH 安装技能并获得中央统计，管理员可热启用自动审查并在已有会话使用。中央更换模拟模型供应商的 Key 后，同一会话可继续执行。重启回读附件及模型配置，SSH 故障恢复后原会话读回原项目文件。该次临时服务与数据库 schema 已清理。 [插件分发说明](../../plugins/README.md) · [会话恢复实现](../../plugins/packages/user-environment/src/session-recovery.ts)

此前组合复验使用认证 `0.0.54`、插件管理 `0.0.11` 和用户环境 `0.0.33` 的实际交付归档，在全新原版 Profile 和独立 Chrome 中确认管理员能打开完整原版设置，并通过浏览器选包安装。弹窗自动关闭，成功 Toast 出现，测试插件接口当场可用。新注册成员登录后默认无「设置」入口，服务端拒绝读取全局设置。本次浏览器、测试服务和临时数据库均已清理。 [上传交互](../../plugins/packages/ui-plugin-manager/src/client/upload.tsx) · [设置权限](../../plugins/packages/user-auth/src/native-access.ts)

认证 `0.0.55` 按已确认范围只保留密码重置。用原版 DSH、两个新成员、独立 PostgreSQL 和真实 SSH 复验。成员尝试重置其他账号被拒绝，管理员重置后目标账号的旧登录和旧密码失效，新密码可登录同一账号。两个账号仍可读取各自的会话和原附件，目标账号的默认工作区 ID 和原 SSH 文件保持一致。临时服务与测试数据已清理。 [密码重置实现](../../plugins/packages/user-auth/src/core.ts) · [密码重置测试](../../plugins/packages/user-auth/tests/management-core.test.mjs)

六个 UI 插件同步当前前端规范。认证 `0.0.55` 保留用户表和初始密码草稿，模型 `0.0.35` 在刷新失败时保留提供商与配置输入，插件管理 `0.0.12` 在有缓存时以单条 Toast 报告刷新失败。技能商店 `0.0.19` 将「安装」放在卡片标题旁。轨迹 `0.1.9` 与提示词优化 `0.2.24` 使用布局对应的骨架屏。提示词优化只显示「还原」「保存」两个表单动作，模型下拉支持方向键和焦点返回。上述交互在独立 Chrome 中使用真实组件和受控响应验证。 [提示词优化设置](../../plugins/packages/prompt-enhancer/src/client/SettingsPage.tsx) · [技能卡片](../../plugins/packages/skill-marketplace/src/client/Page.tsx) · [轨迹页](../../plugins/packages/ui-trajectory/src/client/TrajectoryPage.tsx)

全部 12 份当前自研归档在同一个全新官方 `0.2.2-rc.3` Profile 完成组合复验。管理接口按包各列出一次并返回对应版本。选用 PostgreSQL 后，没有选中的 MongoDB 和 S3 组件在清单中保持禁用。普通成员的技能商店和提示词优化前端资源由中央发布，管理接口、轨迹和提示词优化的全局设置按角色限制。实测新成员通过 SSH 创建各自的默认工作区，重启后回读会话与附件，管理员重置密码后同一账号保留会话、附件和工作区内容。自研技能商店实测发布构建包、安装到目标成员自己的 home 并记录中央下载数。提示词优化实测通过中央模型使用更新后的测试 Key。测试采用空白数据库和模拟模型上游，结束后已清理临时 Profile、容器及网络。 [技能安装](../../plugins/packages/skill-marketplace/src/central-http.ts) · [提示词优化模型调用](../../plugins/packages/prompt-enhancer/src/routes.ts) · [插件清单](../../plugins/packages/ui-plugin-manager/native.js)

### 本轮验收及后续范围

- 普通成员的设置授权已通过 Web 验收。企业 Desktop 仍需接入中央账号会话后验收同一设置入口。 [账号操作组件](../../plugins/packages/user-auth/src/client/account/AccountSettings.tsx) · [桌面认证协议](../../plugins/packages/user-auth/src/desktop.ts)
- 本轮按自研插件 UI 验收。R13 涉及的原版输入区样式、布局与预设短标签保留为上游参考。原生统计读数已验证。原版 `InputBar.tsx` 在输入框下方渲染圆环，`ConversationContent.tsx` 在空白会话输入卡片上方渲染工作区与 Agent 模式。 [rc.3 发行](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.3) · [rc.5 输入区](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-conversation/src/client/skeleton/InputBar.tsx)

### R13 上游接口建议

已核对官方 `conversation.content` 工厂、`conversation.composer` 插槽和 rc.3 发布包的客户端导出。工厂开放会话视图和宽度控件，输入区插槽接管时以整块原生输入区为单位。输入卡片已有附加内容的位置，由原版会话组件控制。实现精确布局需要下面三个公开接口。

- 让原版会话组件支持把同一组工作区选择与 Agent 预设控件放进输入卡片。原生切换行为、草稿转移和键盘焦点继续由控件所有者管理。
- 让同一个原版上下文圆环能放在模型左侧。为其弹层提供会话作用域扩展，复用公开的上下文占用、Token 用量、速度和轮次。验收时检查圆环只有一个，模型切换、发送与停止可用。
- 为配置短标签提供稳定的预设 ID 接口。显示名与预设的身份、可用性和管理授权独立，企业版的 Creator 禁用策略继续生效。

## 交付方式、现状和缺口（R19）

采用一个企业服务端和 Web、桌面、移动三个客户端。客户端通过企业地址登录和访问业务，服务端统一处理鉴权、持久化、文件存储、账号隔离和项目执行。同一账号在各端使用相同会话、项目及文件，实际权限由服务端裁决。Web 页面目前由服务端同源提供，可随服务端发布。源码用于开发和维护，交付验收以发布产物为准。所有自研改动放在插件、运行时、部署或独立客户端工程，保持官方源码工作树干净。

| 交付对象 | 交给接收方的内容 | 截至 2026-11-19 的现状与缺口 |
| --- | --- | --- |
| 服务端 | Linux amd64 运行环境镜像、独立应用目录、环境变量模板和部署说明。 | 以 `deepseek-harness` 独立容器为入口，宿主机应用目录和 SSH 凭据目录分别只读挂载，平台状态使用独立数据卷。前一版镜像在新卷和隔离 PostgreSQL schema 中通过首次启动、就绪和重建验证。 [Docker 部署](../../deploy/docker/Docker启动部署.md) |
| Web | 已构建的浏览器界面，由企业服务端随版本提供。用户打开企业地址使用。 | 候选镜像实际通过 Chrome 登录并打开现有 Web 工作台，默认 Standard 预设能新建会话。测试经官方 WebSocket 终端在独立 Linux 账号下写入文件，重建平台容器后读回账号、已命名会话和文件。SSH、平台数据库及 PTY 为真实服务，systemd 生命周期由夹具模拟。真实执行机的 systemd 和附件上传下载仍待专项验收。[本地开发启动](../../deploy/本地开发启动.md) |
| 桌面端 | Windows x64 安装包及简短安装说明。安装后用户填写企业地址、登录并打开工作区。 | 官方 Windows 安装包默认启动本机 Host，可用于验证官方能力。仓库未发现连接本项目企业服务的桌面安装产物。根 README 的 `DSH_DESKTOP_DEFAULT_SERVER_URL` 是旧打包说明，当前官方桌面代码中未找到这个变量。需先核对公开远程接入方式，确认缺少所需能力时使用独立桌面壳，再完成打包和安装验收。官方桌面架构（`harness/apps/desktop/README.zh.md#应用概览`） · [旧打包说明](../../README.md#windows-和-macos-桌面端打包) |
| 移动端 | 后续提供可安装的 Android 应用和通过企业渠道分发的 iOS 应用。 | 目前为需求阶段，未找到移动客户端工程和安装包。本轮暂缓开发、选型和分发工作。[移动端产品方向](../../AGENTS.md) |

## 旧版交付顺序与验收记录

下列内容保留当时的交付计划与验收证据。后续开发按 [当前重整顺序](#当前重整顺序) 执行。

1. **先交付服务端候选版。** 用运行环境镜像与独立应用目录交付官方发行包、管理端和基础插件，提供可复制的部署参数。用隔离容器、测试数据卷、PostgreSQL 和独立 Linux/systemd 执行机验收。检查缺项提示、登录、审批及自动启动个人 Host。建立会话、文件与附件后原位更换应用目录，确认容器 ID 一致、应用版本已更新、数据可读回。用管理员和普通成员测试工作区隔离，校验 SSH 失败时拒绝项目执行。
2. **在同一服务地址验收现有 Web。** 复用网页和已构建的界面资源，随服务端候选版本发布。通过浏览器用新账号走完注册、审批、登录、会话、附件上传和下载。打开交互终端运行测试命令，确认命令在指定 SSH 执行机上以该账号身份运行。断线重连后检查会话和执行结果。记录阻塞交付的缺陷及归属，再按实际责任修复。
3. **再交付 Windows 桌面安装包。** 服务端对外地址和登录、HTTP、WebSocket 稳定后，优先利用官方公开接入方式。缺少可用接口时，独立实现可安装的客户端并加载已发布 Web。用一台没有 DSH 开发工具的 Windows x64 机器安装，配置企业地址并登录。跨 Web 和桌面检查同账号的会话和文件，确认桌面终端和代码继续走同一个 SSH 执行环境。检查服务离线提示、重连和退出，再确认安装包可通过约定的渠道分发。
4. **移动端后续排期。** 复用通过验收的企业地址、认证和业务接口，另行验收 Android 和 iOS 真机安装、登录、文件操作、结果查看和重连。移动端交付不阻塞本轮。

服务端交付以 `deepseek-harness` 为镜像和容器名称。独立的应用目录包含官方 `0.2.2-rc.3`、管理端、Web 资源与八个基础插件。兼容的应用版本通过原位替换宿主机的 `app/` 并启动原容器部署。交付同时提供 `.env.example` 和启动说明。[Docker 启动部署](../../deploy/docker/Docker启动部署.md)

独立应用目录方案已通过配置预检。同一测试容器在宿主机文件更新后启动并读取了新版，容器及镜像 ID 保持一致。另验证了只读发布目录可加载官方 CLI、八个已发布基础插件及管理端产物，并重复装配 profile。真实 SSH 执行及数据库回读待部署验收。

Linux amd64 `server.2` 包已核对归档内容。完整部署包的 SHA-256 为 `38BE6DE284CC6E3A20DBCE938961A9E872796499C2DEF807A890FC7116A2933C`，独立应用包为 `774F47502D27FE9DE26CBE933A73129A060B5A443C1220DA975233DEE82D5085`。

前一版单镜像候选包通过镜像构建和独立容器配置预检，压缩包的 SHA-256 为 `E19CBA47850B596C59B4206C242D444A1A26228114196AE0C958CEBE91B2E7A4`。

前一候选版 `dsh-enterprise:0.2.2-rc.3-server.1` 完成了全新部署和保留测试卷后的容器重建，移除首启变量后原测试成员仍可登录。测试执行机使用真实 OpenSSH 和 Linux PTY，通过测试替代实现管理 systemd 单元。前一候选包的 SHA-256 为 `AD8DBE2D0D61BAD0DC2B8FA9397FF5D582A042BDC58FD3198AC66AF1D9EC09E7`。

## 权限状态标准

账号状态是唯一授权来源。认证服务按角色、账号状态和成员的「设置」授权派生能力清单。插件读取公开状态中的能力清单。

| 状态值 | 取值 | 用途 |
| --- | --- | --- |
| `role` | `admin`、`member` | 决定基础能力和平台权限 |
| `settingsAccess` | `true`、`false` | 认证服务持有的成员设置授权，默认关闭。客户端消费公开的 `feature.settings` 能力 |
| `approval` | `pending`、`approved`、`rejected` | 待审与拒绝只返回状态，不授予任何能力 |
| `enabled` | `true`、`false` | 禁用即清空能力并断开旧会话 |
| `version` | 递增整数 | 角色、账号状态或设置授权变化后使旧会话失效 |
| `capabilities` | 能力清单 | 插件判定可见性与操作 |

| 能力 | 成员 | 管理员 | 说明 |
| --- | --- | --- | --- |
| `system.self.access` | 有 | 有 | 账号操作、改密、退出 |
| `feature.skills` | 有 | 有 | 技能商店，所有已批准账号相同 |
| `feature.automation` | 有 | 有 | 自动化任务；任务数据按账号隔离 |
| `feature.settings` | 按账号授权 | 有 | 左下角的「设置」入口。成员访问个人账号操作，平台配置另行鉴权 |
| `feature.users` | 无 | 有 | 用户管理 |
| `feature.plugins` | 无 | 有 | 插件管理、上传、安装 |
| `feature.trajectory` | 无 | 有 | 轨迹页 |
| `feature.agents` | 无 | 有 | 智能体团队与子智能体 |
| `platform.settings.read/write` | 无 | 有 | 平台配置读取与写入 |
| `platform.users.read/manage` | 无 | 有 | 账号读取与管理 |

对外接口：`ctx.userAuth.identityOf(peer).authorization` 的 `capabilities` 是标准；`/auth/state/v1/me` 对已登录账号返回同一份状态。`authorization.features` 只是迁移期的兼容投影，由 `capabilities` 与已注册产品区域推导，新代码不得读取。用户管理页与账号操作由 `user-auth` 提供。

## 源码改动归集

下表记录重整前的源码职责和验收快照，现行装配以 [自研源码与装配](#自研源码与装配) 为准。

| 原官方源码改动域 | 归入需求 | 现实现位置 | 运行验证 |
| --- | --- | --- | --- |
| 认证入口、会话准入、owner Remote 守卫 | R04、R05、R06 | `user-auth`（含管理页与设置中的账号操作） | rc.3 归档通过 `check-packages`。隔离 Web 已验证免审核注册、普通成员直接登录、独立 SSH 工作区就绪及管理接口拒绝。 |
| 账号审批、角色、最后管理员保护 | R04、R05 | `user-auth` 的 core/management | 同上 |
| 按用户 `features` 裁剪菜单与入口 | R05、R06 | `user-auth` 能力清单（`features` 仅兼容投影） | 同上 |
| 每账号 Linux 账号、home、配额、Host 单元、隧道端口 | R07、R08、R10 | `user-environment`、`runtime/server/gateway` | 隔离环境已验证建号、私有 home、Host 启动及 SSH 转发。真实 systemd 和正式装配待验。 |
| 旧账号个人 Host 恢复 | R04、R07、R08 | 平台在认证和业务装配就绪后恢复持久化的失败记录。个人 Host 准备失败时保留登录表单，通过 Toast 提示。用户再次登录同一账号并通过认证后，通过 SSH 重新准备原 Linux 账号的 Host。 | 使用现有 PostgreSQL、Debian、admin 的历史失败记录和同一官方实验插件组合，在隔离实例中通过真实浏览器验收。第一次登录只显示失败 Toast，再次登录进入原测试工作区，原会话、文件、Linux UID 和 home 保留。 |
| 统一执行入口与跨账号隔离 | R02、R07、R08 | `user-environment` 的每账号 Host 与平台转发 | 隔离环境已验证不同 UID、跨账号 home 拒绝及退出断开 WebSocket。正式 3080 待验。 |
| 持久化与文件存储供应商 | R09、R10 | 5 个中央存储 provider 和个人 Host 的授权接口 | 归档校验通过。中央接口覆盖相同会话 ID 的账号隔离、附件归属、重启持久化和上传过程中撤权。 |
| 全局模型配置、复用官方 Models 表单 | R05、R06 | `ui-model` 持久化全局配置并代理推理，个人 Host 在当前进程内刷新官方适配器 | 隔离 Web 已验证配置写入 PostgreSQL。双账号验收中，首次保存、轮换 Key、刷新模型目录时，个人 Host 进程与已有 WebSocket 保持连接。通过本地模拟上游核对推理使用新 Key，并验证账号间令牌不可互用。 |
| 轨迹页替换官方旧轨迹 | R11 | `ui-trajectory` | 隔离 Web 验证中央安装及管理员入口。普通成员收不到轨迹模块。正式 systemd 装配及实时工具内容的权限验收继续按资源接口核对。 |
| 技能商店、`SKILL.md` 解析与加载归因 | R12 | `skill-marketplace` | 验证中央目录、安装回执和真实 SSH 工作区落盘，跨 Host 使用量统计待验。 |
| 插件上传、受信安装、配置应用 | R12、R14 | `ui-plugin-manager` 与 Web 网关 | 隔离 Web 已验证管理员启停官方实验插件、重启后保留选择、上传约 7 MB 的轨迹包及成员管理接口拒绝。 |
| 构建包上传与服务端热更新 | R12、R14 | 上传入口接受选择、粘贴和拖放的 `.tgz` 文件。点击「安装」后提交，成功自动关闭并用 Toast 反馈。中央服务管理归档和全局清单，执行前复核管理员权限，只重新加载目标插件。提示词优化的 Web 组件从中央发布。 | 隔离浏览器实际安装后自动关窗并显示 Toast。已验证同名包升级、失败回滚、启停、卸载。提示词优化通过真实浏览器验证中央安装、草稿改写和原页面热升级，两个工作区的 SSH 连接保持在线。 |
| 设置中的内置插件清单 | R12、R14 | Web 网关核对设置权限并读取中央业务 Host 清单 | 停止两个测试账号的个人 Host 之后，管理员仍能读取中央清单，未登录请求被拒绝。 |
| 独立容器、3080 入口、执行机部署 | R15、R10 | `deploy/docker`、`runtime` | 前一候选版已完成首次启动和容器重建。正式执行机验收待排期。 |

旧台账（已停用）统计 859 个 Harness 文件、1007 个代码段，其中 667 个是自研目录新增，192 个是官方侧新增、修改或删除。该数字只用于追溯旧方案，不再作为交付范围。

## 自研源码与装配

`plugins/packages` 共 12 个运行和业务插件。原 `configuration` SDK 已随协议一起删除。原共享的文件存储、网关策略和表单组件由各自插件维护。

| 目录 | 作用 |
| --- | --- |
| `user-auth` | 账号、会话、审批、能力清单，以及用户管理页和设置中的账号操作 |
| `user-environment` | 中央工作区、会话和任务的账号归属，按账号绑定 SSH 执行作用域，会话恢复和工具审批 |
| `persistence-postgres`、`persistence-mongodb` | 两种持久化供应商、会话和业务记录、命名空间所有权 |
| `fs-postgres`、`fs-mongodb`、`fs-s3` | 二进制文件、GridFS、S3 或 MinIO 对象和附件存储 |
| `ui-model` | 全局模型配置、供应商发现及复用官方模型表单 |
| `ui-plugin-manager` | 平台级插件管理界面，使用服务端全局清单，并按管理员权限注册入口 |
| `ui-trajectory` | 独立轨迹页和会话轨迹读取 |
| `skill-marketplace` | 技能商店、安装范围、Markdown 预览、统计及平台就绪端点 |
| `prompt-enhancer` | 输入框悬停生成建议问题，按 Tab 改写更清晰的提示词 |

在独立的原版 DSH Profile 用 `plugin --profile web add` 安装基础归档。各包通过自带的 `cordis.patch.yml` 接入认证、中央会话和 SSH 作用域、模型配置及插件管理。正式部署入口另立阶段。 [多插件开发说明](../../plugins/README.md)

## 交付归档

`plugins/tgz/base`：`persistence-postgres`、`persistence-mongodb`、`fs-postgres`、`fs-mongodb`、`fs-s3`、`user-auth`、`user-environment`、`ui-model`、`ui-plugin-manager`。
`plugins/tgz`：`skill-marketplace`、`ui-trajectory`、`prompt-enhancer`。

12 个自研归档均已构建，并通过 [`check-packages.mjs`](../../plugins/scripts/check-packages.mjs) 的名称、版本、导出与运行时相对导入校验。现有第三方归档 `dsh-plugin-dsh-db` 与 `dsh-plugin-skill-manager` 已核对包名、版本和中央安装。以各包的 `version` 和交付归档为准。下表是重整前的归档快照，用于追溯已有测试，版本均带 `0.2.2-rc.3-` 前缀。

此前七个非存储自研包回归共通过 603 项，两项外部认证后端测试跳过。本轮更新六个 UI 归档。12 个现行自研归档均通过类型与归档检查，发布目录共 14 个包，按包内 `package.json` 名称各一份。

| 包 | 版本 | SHA-256（前 12 位） |
| --- | --- | --- |
| `dsh-plugin-user-auth` | 0.0.42 | `E49517402C32` |
| `dsh-plugin-user-environment` | 0.0.21 | `9CB778CD9BAE` |
| `dsh-plugin-persistence-postgres` | 0.0.25 | `7A6852FE9C6F` |
| `dsh-plugin-persistence-mongodb` | 0.0.20 | `9F251F83F044` |
| `dsh-plugin-fs-postgres` | 0.0.25 | `86F33ACDFA59` |
| `dsh-plugin-fs-mongodb` | 0.0.20 | `F7EC1932757D` |
| `dsh-plugin-fs-s3` | 0.0.21 | `C03C9CD4DA31` |
| `dsh-plugin-ui-model` | 0.0.31 | `225CF5031D0D` |
| `dsh-plugin-ui-plugin-manager` | 0.0.7 | `45D5FA9889D8` |
| `dsh-plugin-ui-trajectory` | 0.1.7 | `3346B0DFF059` |
| `dsh-plugin-skill-marketplace` | 0.0.15 | `99908DE32164` |
| `dsh-plugin-prompt-enhancer` | 0.2.21 | `0F917F51A4F6` |



## 构建与打包的独立化要求（R18）

1. `check`、`test`、`build`、`pack` 在只有官方源码、没有 `harness/node_modules` 与 `harness/**/lib` 的机器上通过。
2. 每个包产出 `0.2.2-rc.3-<x.y.z>` 归档，`check-packages` 校验通过。
3. 归档复制到 `plugins/tgz` 与 `plugins/tgz/base`，按包名每个插件只留一份当前归档。
4. 归档安装到官方 rc.3 的独立 profile 后，组件加载与实际功能分别验收。

已解除：`tsconfig` 的 `paths`/`typeRoots`、harness 的 `tsc`、`shared/` 源码、`build-whale` 的源码转译、技能解析的私有导出、客户端构建与测试工具链（`scripts/build-client-plugin.mjs`、`scripts/client-test-setup.ts`）。`user-auth` 合并后 20 项客户端测试通过。

归档通过检测后，再单独核验实际加载、账号权限和业务行为。 [当前验收情况](#插件中央化迁移)

在归档通过 `check-packages` 之前，不把未通过构建的包打成 rc.3 归档；归档是验收结果，不是迁移进度的占位。

## 历史记录

- 2026-11-23：现有 Debian 测试容器无法建立 systemd 的只读绑定挂载。测试服务由个人 Linux 账号建立指向受保护共享插件目录的链接，保留原 profile 组件，停用共享插件后恢复。浏览器验收结束后关闭测试服务并清理隔离数据，真实 admin 的失败记录保持原样。
- 2026-11-23：模型变更与个人 Host 生命周期解耦，设置内置插件改读中央清单。使用现有 Debian 和 PostgreSQL 的临时数据完成双账号验收，结束后关闭测试服务并清理测试账号与 schema。推理使用模拟上游；正式 3080 与真实供应商调用另行验收。
- 2026-11-20：本地 Web 13081 已验证就绪时输出访问地址。「更多」菜单与按钮等宽，菜单项间距为 1px，悬浮只高亮当前行。三点菜单提供 npm 安装和上传构建包。上传弹窗使用自定义选包控件并显示文件名，设置按钮移除悬浮提示。浏览器验收验证选包及按钮状态，未提交安装请求。
- 2026-11-19：记录服务端、Web、桌面和移动交付要求与验收顺序。`user-auth` 更新到 `0.0.28`，首启管理员、注册、改密与重设密码默认接受 6 至 128 个字符。验证纯数字、纯字母及 5、6、128、129 个字符的边界。
- 2026-11-16：当前 3080 使用此前已发布的 Docker 镜像和发布卷。已通过管理员登录验证技能商店 `0.0.8` 的列表、插件详情和既有会话。
- 2026-11-16：当前服务因个人运行环境忙而拒绝正常停机。旧目录保留三个 Compose 覆盖文件以及 ingress、MinIO、PostgreSQL 的三个挂载源文件。
- 2026-11-17：`harness` 重置为官方 rc.3 源码；`shared/` 删除；插件依赖改为官方 npm `0.2.2-rc.3`；客户端构建迁移到 `plugins` 工程。
- 2026-11-17：`ui-trajectory` 构建与测试迁出 harness，改用 plugins 工作区的 rolldown/typescript/vitest，产出 `0.1.4` 归档。
- 2026-11-18：`user-auth` 0.0.27（authorizationState 降级与 gateway 测试适配）、`user-environment` 0.0.5（启动对账、按会话撤销网关）、`skill-marketplace` 0.0.11（去认证依赖）、`prompt-enhancer` 0.2.17、`ui-trajectory` 0.1.5；runtime 发布件改为固定官方 CLI + 11 个受信归档。
- 2026-11-17：包清单收敛为 11 个并删除自研 `configuration` 协议。删除 8 个旧插件，`user-management`、`user-personal-center` 的界面并入 `user-auth`（`0.0.24`），执行与网关能力由 `user-environment` 承接。10 个包产出 rc.3 归档并通过校验。

## 旧任务表逐项索引

以下为 2026-W46 旧表中的 52 项名称和历史状态。49 项完成，1 项待交付，1 项暂缓，1 项后续安排。新的验收以本清单正文和实际环境为准。

| 序号 | 历史状态 | 任务 |
| --- | --- | --- |
| 1 | 完成 | Web 与 Desktop 共用 3080 服务 |
| 2 | 完成 | 首次启动与日常设置 |
| 3 | 完成 | 会话持久化、附件与共享模型 |
| 4 | 完成 | 注册、普通成员自动启用与管理员权限 |
| 5 | 完成 | 用户管理界面 |
| 6 | 完成 | 原生设置入口、本人改密与退出 |
| 7 | 完成 | 普通账号设置授权与撤权 |
| 8 | 完成 | Web 终端通过 SSH 执行 |
| 9 | 完成 | 独立轨迹页 |
| 10 | 完成 | 旧集中配置插件清理 |
| 11 | 完成 | 插件归档缓存清理 |
| 12 | 完成 | 统一源码目录与升级台账 |
| 13 | 完成 | 管理员重置用户密码与配置 |
| 14 | 完成 | 设置各 Tab 精简说明 |
| 15 | 完成 | 插件主页精简 |
| 16 | 完成 | 输入框模式菜单精简 |
| 17 | 完成 | 设置中的「系统配置」入口 |
| 18 | 完成 | 聊天输入区与 Token 统计布局 |
| 19 | 完成 | 已打开页面的设置撤权联动 |
| 20 | 完成 | 当前模型设置版本与保存 |
| 21 | 完成 | 网关统一鉴权加固 |
| 22 | 完成 | 普通成员轨迹权限与撤权联动 |
| 23 | 完成 | 桌面独立安装与首次工作区同步 |
| 24 | 完成 | 同账号 Web 与桌面执行隔离 |
| 25 | 完成 | 插件命名统一 |
| 26 | 完成 | 关闭全部客户端后 SSH 任务继续 |
| 27 | 完成 | 桌面掉线后由 SSH 接手 |
| 28 | 完成 | 主服务 Docker 部署与容器外双端统一验收 |
| 29 | 完成 | 登录和两段等待的彩色鲸鱼 |
| 30 | 完成 | 桌面关闭后本机终端与代码由 SSH 接手 |
| 31 | 完成 | 登录页移除账号状态说明 |
| 32 | 完成 | 配置向导精简与模型单标题 |
| 33 | 完成 | 进入工作区的中转页彩色鲸鱼 |
| 34 | 完成 | Linux 服务端和 Web 挂载部署 |
| 35 | 完成 | Compose 固定容器和镜像命名 |
| 36 | 完成 | Windows x64 测试包与内置后端地址 |
| 37 | 完成 | 中文版 README 与启动、构建命令 |
| 38 | 完成 | 表单宽度与校验 Toast 统一 |
| 39 | 完成 | 管理员验证密码查看按钮 |
| 40 | 完成 | 表单标准命名与错误 Toast 样式 |
| 41 | 完成 | 首次登录读取挂载配置 |
| 42 | 完成 | 内置插件独立挂载配置 |
| 43 | 完成 | 启动前配置双列表单 |
| 44 | 完成 | 启动前供应商选择菜单 |
| 45 | 完成 | Compose 默认启动容器整理 |
| 46 | 完成 | 独立 SSH 执行机默认启动 |
| 47 | 完成 | 终端配置本机执行 |
| 48 | 完成 | 首次配置表单自适应布局 |
| 49 | 完成 | 首次配置模型页 |
| 50 | 待交付 | 技能商店 |
| 51 | 暂缓 | 入场动画 |
| 52 | 后续安排 | Android、iOS 独立客户端 |
