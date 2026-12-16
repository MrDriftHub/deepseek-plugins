# 用户认证与权限

`dsh-plugin-user-auth` 为企业中央服务提供账号、登录、角色与授权状态。原版 DSH `0.2.3-alpha.3` 的 Web Profile 可直接加载发布包。

## 官方 Host 接入

在官方 Web Profile 安装本包、用户环境及所选的中央持久化提供方。发布包的 Cordis patch 保留官方浏览器连接模块，用中央账号身份处理 HTTP 和 WebSocket。中央账号通过平台登录页登录，原版宿主所有者的远程配对和登录链接随中央认证组合停用。

Web 直连允许本机回环地址。服务器网关部署由网关验证浏览器访问的 Host 并通过 HTTPS 转发，同时覆盖 `X-Forwarded-Proto` 和 `X-DSH-Ingress-Key`，其中密钥与中央服务的 `DSH_AUTH_PROXY_SECRET` 一致。`DSH_AUTH_BACKEND` 可指定已启用的持久化后端，缺省时沿用中央持久化选择。`DSH_AUTH_REGISTRATION_ENABLED=false` 可关闭公开注册。部署管理员通过 `DSH_AUTH_BOOTSTRAP_USERNAME`、`DSH_AUTH_BOOTSTRAP_PASSWORD`、`DSH_AUTH_DEPLOYMENT_ADMIN_ID` 配置。个人 SSH 连接在工作区执行时建立。

首页经官方 WebServer 资源接口渲染发布版页面，将已认证的 Peer 交给原生首屏状态渲染，返回 `Cache-Control: no-store`。普通成员无需等待个人 SSH 或再次加载页面才能获得自己的工作区权限。

企业 Bundle 通过官方 Cordis 服务隔离保留原 WebServer 监听器，并由账号服务代理公开路由注册。标准插件注册到 `/plugins` 的 HTTP 路由和匹配的升级连接，执行前均重新校验中央账号会话、Host、Origin 与 Fetch-Site；认证服务尚未就绪时拒绝业务请求，退出后关闭该会话仍打开的响应和升级连接。其他官方路由、登录资源和受信调用方的 `readResource(request, peer)` 保持原约定。此入口只负责登录准入；第三方插件自身仍负责业务权限和账号数据隔离，安装到同一 Host 不会自动让其共享目录或连接配置按账号隔离。未加载企业 Bundle 的原版单机 WebServer 不受影响。

中央组合通过 `dsh-plugin-user-auth/native-access` 注册 `dshAccount` 资源授权策略。工作区归属来自 `platform.workspaceOwnership.v1`，会话归属来自 `platform.sessionOwnership.v1`。只有工作区适配器启用了账号隔离的创建入口，才开放 `workspace/create` 和 `workspace/initializeDefault`。会话创建要求账号专用会话入口已就绪，请求引用的工作区和已有会话均须属于本账号。状态撤回或登录会话失效时收回相应权限。

本人会话支持原版的 `/compact`、`/feedback`、`/goal`、`/permission` 和 `/plan` 文本命令。权限按实际会话 ID 检查，由原版命令处理输入和会话状态。

Office 预览由 `platform.officePreviewAvailability.v1` 的 `{version:1}` 就绪状态启用。当前已认证且可访问自己系统的账号可读取全局 `officeKit/generation`；`officeKit/render` 只授予本账号拥有的会话，官方调用参数 `workspaceFileScopeId` 仍按会话资源校验。管理员不因此取得其他账号的预览权限。不授予全局渲染、转换或引擎管理操作；Office 服务挂载、撤回、会话归属变化及登录撤权会刷新原生授权。文件读取和转换仍由对应能力所有者执行，认证插件不读取文件、转换文档或修改执行环境。

## 企业部署管理员

企业 Web 每次启动读取 `DSH_AUTH_BOOTSTRAP_USERNAME` 和 `DSH_AUTH_BOOTSTRAP_PASSWORD`。部署管理员、口令派生值和登录会话保存在认证进程内存中。修改这组配置后，重启服务应用新凭据并重新登录。

固定 UUID 使部署管理员在重启后仍关联原工作区。管理员账户与登录会话由中央认证服务管理。业务用户列表显示已注册账号，账号和后来授予的管理员角色保存在所选数据库。

## 注册、审核与角色

公开注册要求提供用于登录的唯一账号（`username`）、用于展示的用户名（`displayName`）及密码（`password`）。新账号默认立即启用为普通成员，首次使用工作区时由用户环境插件准备个人 Linux 环境。历史待审账号可以受限登录查看状态、退出或改密。拒绝或禁用账号不能登录。

首次管理员、注册、改密和管理员设置重置密码默认接受 6–128 个 Unicode 字符，支持纯数字或纯字母。部署者可以用 `DSH_AUTH_MIN_PASSWORD_LENGTH` 提高最小长度，最高可设为 128。新规则用于设置密码，已有账号仍使用原密码登录。

Web 登录成功后进入中央页面。独立登录页在 Web 壳加载前显示登录与注册结果。原生弹窗内的校验信息随表单显示，退出失败使用官方 Toast。成员可以通过原工作区入口重试个人环境准备。

服务端计算 `authorization={role,approval,enabled,version,capabilities}`。可用的普通成员可访问自己的系统、技能、自动化任务和会话轨迹。

`feature.trajectory` 通过 `toolResults/availability` 控制页面入口。普通成员和管理员都只能订阅本人会话的 `toolResults/watch`，历史事件和附件沿用各自的会话授权。

角色和「设置」访问授权随同一个账号版本保存。变更使该账号的旧登录会话失效，账号重新登录后取得最新权限。注册字段不能授予角色，最后一位可用管理员不能被降级或禁用。

角色、审核及启用状态变化使用账号版本检查，在持久化提交后撤销该账号全部旧会话和设备授权。账户级事件使个人系统立即拒绝新请求，并取消分配、模型流和执行授权，停止已有运行时；数据保留。已执行完成的外部副作用不能撤回。浏览器通过同一个已鉴权的原版 Remote WebSocket 订阅本账号交互。撤权或会话到期会关闭连接，客户端随即清除身份缓存并向服务端重新读取权限。缺少已连接的账号传输时，管理及成员设置沿用原有身份事件订阅。

## 管理页面与接口

用户认证包在侧栏上方的「更多」中提供「用户管理」页面。管理员可搜索、筛选、分页、授权、注销、重置密码和删除业务账号。入口仅对有用户管理权限的管理员可见，后端独立校验管理权限。修改角色及授予或撤销「设置」访问权目前保留在服务端管理接口，页面的后续入口由产品确认。全局插件管理界面由独立的 `dsh-plugin-ui-plugin-manager` 提供。

管理员可以将业务账号的密码重置为统一初始密码。保存后撤销目标账号的旧登录，保留工作区和历史会话。部署管理员的凭据继续由部署配置管理。

普通成员在工作区左下角退出登录。获授权成员还可通过 `feature.settings` 打开个人设置修改密码。具有 `platform.settings.read` 的管理员从左下角打开完整原版设置，在通用设置中退出。官方表单和变更通知按已发布配置提供数据，字段值按声明脱敏。全局保存要求独立的 `platform.settings.write`，且只修改已发布命名空间中的可实时更新字段。设置变更与失效通知只提示客户端重读服务端状态。注册成功后回到登录表单，提示用户记住密码。

公开账号接口：`GET /auth/me`；`POST /auth/register`、`/auth/login`、`/auth/logout`、`/auth/password`。管理接口：`GET /auth/manage/v1/me`、`/users`、`/watch`；`POST /auth/manage/v1/users/:id/approve|reject|enable|disable|role`。变更必须同源 JSON，并携目标账号 `version`；操作者取自服务器会话，不能提交 actor、userId 或任意角色以绕过权限。

Host 消费者通过 `userAuth.authorizeSession(sessionId, capability)` 或可信资源分配使用的 `authorizeUser(userId, capability)` 判断能力。资源操作同时校验账号与目标资源的归属。中央服务核验管理请求的 Host、Cookie 与 Origin。个人 Linux 执行和全局模型配置由对应插件负责。

`platform.accountLifecycle.v1` 向受信服务提供 `state(accountId)` 和 `deletions()`。普通成员及业务管理员共享 `member` 执行归属。待审、拒绝和禁用账号的执行状态为 `disabled`。已完成的删除留存账号 ID 和版本，服务重启后仍可读取。`platform/account-lifecycle-changed` 只触发重新读取。归档执行方需要按账号 ID 复核 `deleted` 状态和对应版本。

## 持久化与凭据

注册账号和登录会话写入中央 durable KV 的 `dsh_auth`。设备授权保存在 `dsh_auth_devices`。管理审计保存在 `dsh_auth_audit`，包含操作者和目标 ID、动作、版本及时间。

密码使用随机盐 scrypt，数据库只保存派生值；浏览器不透明 Cookie 为 HttpOnly、SameSite=Strict，HTTPS 带 Secure 和 `__Host-`。会话只保存令牌 SHA-256，公开 HTTP 正文不返回密码、哈希或浏览器令牌。Native 的 PKCE/一次性设备批准与浏览器会话交换保留，每个授权入口及异步持久化后都重新检查业务能力。

配置由导出的 `Config` 校验，数据库连接与凭据归对应供应商和凭据服务。`bootstrapUsernameRef`、`bootstrapPasswordRef` 默认仅为上述环境引用名；实际值不写入插件 patch、交付归档或日志。非回环部署要求 HTTPS；任意转发协议和 IP 头均不作为身份依据。

## 验证与限制

验收覆盖官方 Web Profile 登录和注册、管理员与普通成员的资源隔离、会话撤权，以及连接现有中央数据库和独立 SSH 执行机的双账号测试。

自助改密需要当前密码，成功后撤销旧会话。未启用品牌插件时，登录注册复用官方 MIT 欢迎页鲸鱼渲染器与图集，构建保留源码摘要和许可证。

## 公开账号页外观槽位

登录、注册、系统准备和账号页由本插件渲染。宽屏登录卡片等宽分栏，680px 及以下使用单栏。账号表单、密码显隐、找回提示、校验、提交、审核和跳转均由账号插件维护。主题不参与认证。

独立 Host 插件通过 Cordis 同步事件填充各个槽位。每个事件只接收一个回调，提供方在回调中提交一次带有 `version: 1` 的静态对象。字段类型见导出的 `AccountSlotsV1`。各槽位可来自不同的插件。未提供、重复提交、值无效或监听器同步抛错时，仅对应槽位回到默认值。监听器随插件卸载撤销，刷新页面生效。登录页面和样式表按请求读取声明，请在插件启用期间返回稳定值。

| 事件名 | 字段 | 未提供时 |
| --- | --- | --- |
| `user-auth/brand` | 应用名称 `name`（最多 48 字符）、图标 `icon` 和可选的 `touchIcon` | 原有页签与图标 |
| `user-auth/background` | 卡片外的底色 `color` 或背景图 `src`，可同时设置 | 默认浅灰底 |
| `user-auth/palette` | `colors` 对象，可逐项指定 `surface`、`text`、`muted`、`border`、`primary`、`hover`、`link` | 各项沿用默认值 |
| `user-auth/providers` | `items` 数组，最多三项，每项包含唯一的 `id`、`label`（最多 32 字符）和可选的 `icon`。传空数组隐藏该组及分隔线 | Apple、Google、Meta 三个禁用按钮 |
| `user-auth/visual` | `type: 'image'` 搭配 `src`，可选 `motion: 'none' 或 'drift'`、`position`（0 至 100 的整数，横向取景百分比）、`still`（低动态偏好下的静态替代图）。`type: 'none'` 仅留空右栏 | 账号插件自带动画 |

```js
ctx.on('user-auth/background', put => put({ version: 1, color: '#faf6ee' }))
ctx.on('user-auth/visual', put => put({
  version: 1, type: 'image', src: '/assets/scene.webp', motion: 'drift', position: 80,
}))
ctx.on('user-auth/providers', put => put({
  version: 1, items: [{ id: 'enterprise', label: '企业账号', icon: '/assets/mark.svg' }],
}))
```

供应商仅开放展示，保留禁用状态及原有提示。只支持账号密码认证，不能通过外观声明开通第三方登录。`id` 以小写英文字母开头，限 32 位小写字母、数字、下划线及连字符。名称和标签不能为空，禁止控制字符和尖括号。色值为六位十六进制，如 `#1a5b91`。

图片由提供方公开发布为同源匿名静态资源，使用以单个斜杠开头的站内路径，最长 256 字符。目录名只用英文字母、数字、下划线或连字符，文件名可含点分隔的版本号。允许 PNG、SVG、WebP、AVIF、JPEG、JPG、ICO 和 GIF。禁止链接参数、锚点、路径转义及 `/auth/`、`/api/`、`/plugins/`、`/system/` 下的地址。系统开启减少动态效果时，关闭内置漂移动效。使用自身带动画的图片时需另提供静态 `still`。

事件不传递请求、身份、输入内容和凭据。槽位不接受额外字段、布局、脚本、HTML、跳转链接或外部样式表。

## Model Experience

本包不新增模型工具、提示词或模型调用，不改变 token 与 KV 缓存。账号审批、授权角色及权限扩大均为用户操作，不提供 Agent 自动批准入口。
