# 用户认证

`dsh-plugin-core-authentication` 负责账号注册、登录、口令、账号状态和会话撤销。企业 Web 同时启用 `dsh-plugin-core-gateway` 和 PostgreSQL 存储。业务插件自行注册页面和操作权限。

## 页面与请求入口

| 功能 | 页面 | 请求处理 |
| --- | --- | --- |
| 登录 | [LoginPage.js](src/client/standalone/pages/login/LoginPage.js) | [login.ts](src/server/routes/login.ts) |
| 注册 | [RegisterPage.js](src/client/standalone/pages/register/RegisterPage.js) | [register.ts](src/server/routes/register.ts) |
| 账号 | [AccountPage.js](src/client/standalone/pages/account/AccountPage.js) | [account.ts](src/server/routes/account.ts) |
| 设备授权 | [DeviceApprovalPage.js](src/client/standalone/pages/device/DeviceApprovalPage.js) | [desktop.ts](src/server/services/desktop.ts) |
| 登录后的个人设置 | [AccountSettings.tsx](src/client/settings/AccountSettings.tsx) | [password.ts](src/server/routes/password.ts) |

`GET /auth/login` 返回 [HTML 外壳](public/login.html)。登录与注册在同一入口切换，由 [standalone/index.js](src/client/standalone/index.js) 装配，分别提交到 `POST /auth/login` 和 `POST /auth/register`。构建脚本将独立页面打包为 `lib/auth.js`。宿主内的账号入口由 [slots/account.ts](src/client/slots/account.ts) 接入 `settings.launcher` 和 `sidebar.settings`。左下角「个人中心」展示当前账号、符合条件的修改密码操作和退出登录。账号初始密码通过认证仓库加密保存到 `dsh_auth_settings`。部署账号和认领码使用环境变量。

## 接入服务

| 服务 | 用途 |
|---|---|
| `userAuth.identityOf(peer)` | 核验由本服务签发且仍有效的登录身份 |
| `userAuth.isDeploymentAdministrator(peer)` | 校验登录账号是否对应部署配置指定的管理员 UUID |
| `userAuth.listActiveAccounts(peer)` | 持有 `platform.users.read` 时返回可用账号的 ID 和登录名 |
| `authorizationState` | 客户端通过 `getSnapshot()` 和 `subscribe()` 读取当前登录状态。区分角色 `administrator` 与固定部署身份 `deploymentAdministrator` |
| `platform.accountLifecycle` | 提供账号状态、删除记录和版本，供资源管理者复核 |
| `authentication.accounts` | `list`、`get`、`snapshot`、`approve`、`enable`、`disable`、`resetPassword`、`delete`。每次调用核验授权协调器传入的单次操作凭证 |
| `authentication.providers` | 受信的身份提供方注册校验方法，返回注销函数 |

[事件契约](src/contracts/events.ts) 区分账号事件与外观槽位。注册提交后触发 `user-auth/registered`，待审核时另发 `user-auth/registration-pending`。账号变更、会话撤销和生命周期变化分别通知 `user-auth/account-changed`、`user-auth/session-revoked` 和 `platform/account-lifecycle-changed`。`user-auth/system-status` 查询个人环境状态。外观提供方可通过 `user-auth/brand`、`user-auth/background`、`user-auth/palette`、`user-auth/providers` 和 `user-auth/visual` 声明公开展示数据。

[authorizationState](src/client/state/authorization-state.ts) 从 `GET /auth/state/v1/me` 读取身份、账号状态、版本和平台能力，提供 `getSnapshot`、`subscribe`、`refresh`。连接重置时清空旧值并重新读取。业务页面与操作权限由 `access.state` 提供。

`monitoring.events` 记录登录、退出、注册和账号状态变更。登录失败的申报账号作为目标，未核实身份的请求按匿名记录。

## 外部身份登录

提供方负责校验外部凭据及维护与本地账号的绑定。通过 Cordis 注入 `authentication.providers`，在自身生命周期内注册。

```ts
ctx.inject(['authentication.providers'], active => {
  const providers = active.get('authentication.providers')
  active.effect(() => providers.register({
    id: 'enterprise',
    async verify({ credential, origin, signal }) {
      const subject = await verifyExternalCredential(credential, origin, signal)
      const accountId = subject && await findBoundLocalAccount(subject)
      return accountId ? { accountId } : undefined
    },
  }))
})
```

上述两个查询函数由提供方实现。客户端同源 POST `/auth/login/enterprise`，JSON 仅传 `credential`。服务端复用本地登录限流、会话上限、Cookie 和撤销机制。未绑定、待审核、已拒绝、禁用、已删除的账号和固定部署管理员均无法通过外部验证登录。超时、断开连接或注销提供方会中止正在进行的校验。

## 企业部署管理员

Web 默认允许本机回环地址通过 HTTP 直连。`DSH_AUTH_REGISTRATION_ENABLED=false` 关闭公开注册。

- 可信内网使用 HTTP 负载均衡时，在 Web 的 `conf/.env` 中留空 `DSH_WEB_AUTHORITY`，设置 `DSH_WEB_ALLOWED_ORIGINS=http://chat.example.com:8080` 后重启 Web。填写浏览器实际使用的地址，多个用英文逗号分隔。禁止通配符、路径和查询参数。负载均衡须保留原始 `Host`（含非默认端口），后端仍使用容器端口 3080。
- HTTP 会明文传输密码和会话，因此只应在受控网络使用，并限制后端仅允许可信入口访问。这里校验访问地址，客户端身份仍由登录会话确定。即使两个地址都在名单内，也不接受它们之间的跨源操作。
- 优先使用 HTTPS 网关。网关覆盖 `X-Forwarded-Proto` 和 `X-DSH-Ingress-Key`，密钥与 `DSH_AUTH_PROXY_SECRET` 一致。此模式忽略 HTTP 地址列表。

企业 Web 使用 `DSH_AUTH_DEPLOYMENT_ADMIN_ID` 指定固定 UUID。每次启动读取 `DSH_AUTH_BOOTSTRAP_USERNAME` 和 `DSH_AUTH_BOOTSTRAP_PASSWORD`。部署管理员、口令派生值和登录会话保存在认证进程内存中。修改这组配置后，重启服务应用新凭据并重新登录。

固定 UUID 使部署管理员在重启后仍关联原工作区。管理员账户与登录会话由中央认证服务管理。业务用户列表显示已注册账号，账号状态和组织授权分别持久化。

## 注册、审核与角色

公开注册要求提供用于登录的唯一账号（`username`）、用于展示的用户名（`displayName`）及密码（`password`）。首次使用工作区时由 SSH 执行插件准备个人 Linux 环境。

| Web 服务配置 | 新账号处理 |
| --- | --- |
| 不设置或 `DSH_AUTH_REGISTRATION_APPROVAL_REQUIRED=false` | 注册后立即启用为普通成员 |
| `DSH_AUTH_REGISTRATION_APPROVAL_REQUIRED=true` | 注册后待审核，在「用户管理 → 成员」的三点菜单选择「通过」或「注销」 |
| `DSH_AUTH_REGISTRATION_ENABLED=false` | 关闭公开注册，优先于审核开关 |

开关只影响新注册。待审核账号可用本地密码登录查看审核状态、退出或改密，无法进入工作区、使用业务功能或通过外部身份提供方登录。审核后旧会话失效，通过的账号需重新登录。已拒绝或禁用的账号无法登录。

首次管理员、注册、改密和管理员设置重置密码默认接受 6–128 个 Unicode 字符，支持纯数字或纯字母。部署者可以用 `DSH_AUTH_MIN_PASSWORD_LENGTH` 提高最小长度，最高可设为 128。新规则用于设置密码，已有账号仍使用原密码登录。

Web 登录成功后进入中央页面。独立登录页在 Web 壳加载前显示登录与注册结果。原生弹窗内的校验信息随表单显示，退出失败使用官方 Toast。成员可以通过原工作区入口重试个人环境准备。

服务端计算 `authorization={role,approval,enabled,version,capabilities}`。`system.self.access` 允许访问本人的系统。普通对话和自动化任务由登录且启用的账号直接使用。

监控中心在 `monitoring.trajectory` 页签独立核验跨账号只读访问。原生会话控制接口继续按账号隔离。

平台身份（管理员或普通成员）和「设置」访问授权随同一个账号版本保存。变更使该账号的旧登录会话失效，账号重新登录后取得最新权限。注册字段不能授予角色，最后一位可用管理员不能被降级或禁用。

业务角色在「用户管理 → 角色与权限」中管理，由组织选择角色，变更后在线刷新。业务角色不改变平台身份。

平台身份、审核及启用状态变化使用账号版本检查，在持久化提交后撤销该账号全部旧会话和设备授权。账户级事件使个人系统立即拒绝新请求，并取消分配、模型流和执行授权，停止已有运行时；数据保留。已执行完成的外部副作用不能撤回。浏览器通过同一个已鉴权的原版 Remote WebSocket 订阅本账号交互。撤权或会话到期会关闭连接，客户端随即清除身份缓存并向服务端重新读取权限。缺少已连接的账号传输时，管理及成员设置沿用原有身份事件订阅。

## 管理页面与接口

「用户管理」由 `dsh-plugin-core-user` 提供。成员操作通过 `access.permissions` 分别登记。`authentication.accounts` 使用一次性凭证提供账号摘要和受控命令，写入前再次检查操作者会话、授权和目标账号版本。部署管理员由部署配置管理。

管理员可以将业务账号的密码重置为统一初始密码。保存后撤销目标账号的旧登录，保留工作区和历史会话。部署管理员的凭据继续由部署配置管理。

登录后从工作区左下角「个人中心」查看当前账号和退出登录。获授权的业务账号可在此修改密码。个人中心不提供通用设置入口。宿主通用设置仍由 `platform.settings.read` 控制。官方表单和变更通知按已发布配置提供数据，字段值按声明脱敏。全局保存要求独立的 `platform.settings.write`，且只修改已发布命名空间中的可实时更新字段。设置变更与失效通知只提示客户端重读服务端状态。注册成功后回到登录表单，按审核状态显示相应提示。

公开账号接口包括 `GET /auth/me` 及 `POST /auth/register`、`/auth/login`、`/auth/logout`、`/auth/password`。成员管理统一使用同源 `POST /api/user-management`。部署管理员可通过 `POST /auth/manage/v1/reset-password` 设置统一初始密码。

Host 消费者通过 `userAuth.authorizeSession(sessionId, capability)` 或可信资源分配使用的 `authorizeUser(userId, capability)` 判断能力。资源操作同时校验账号与目标资源的归属。中央服务核验管理请求的 Host、Cookie 与 Origin。个人 Linux 执行和全局模型配置由对应插件负责。

`platform.accountLifecycle` 向受信服务提供 `state(accountId)` 和 `deletions()`。普通成员及业务管理员共享 `member` 执行归属。待审、拒绝和禁用账号的执行状态为 `disabled`。已完成的删除留存账号 ID 和版本，服务重启后仍可读取。`platform/account-lifecycle-changed` 只触发重新读取。归档执行方需要按账号 ID 复核 `deleted` 状态和对应版本。

## 持久化与凭据

账号、凭据、登录会话、注销记录、主机绑定和设备授权通过 `persistence.iam` 第一版的 `authentication` 接口保存。认证插件负责审核、密码派生、会话有效性与撤销决策。[存储契约](src/contracts/persistence.ts) 支持在同一事务内更新账号、撤销旧登录并提交关联的成员与授权变更。账号管理事件交给 `monitoring.events` 保存。

密码使用随机盐 scrypt，数据库只保存派生值；浏览器不透明 Cookie 为 HttpOnly、SameSite=Strict，HTTPS 带 Secure 和 `__Host-`。会话只保存令牌 SHA-256，公开 HTTP 正文不返回密码、哈希或浏览器令牌。Native 的 PKCE/一次性设备批准与浏览器会话交换保留，每个授权入口及异步持久化后都重新检查业务能力。

配置由导出的 `Config` 校验，数据库连接与凭据归对应供应商和凭据服务。`bootstrapUsernameRef`、`bootstrapPasswordRef` 默认仅为上述环境引用名；实际值不写入插件 patch、交付归档或日志。转发协议和客户端 IP 头均不作为身份依据。

## 验证与限制

在插件目录运行 `pnpm test`。认证回归测试使用临时回环端口和可替换的内存存储实现，覆盖登录、注册、审核、角色变更、重置密码、撤销会话和身份提供方注销。

自助改密需要当前密码，成功后撤销旧会话。未启用品牌插件时，登录注册复用官方 MIT 欢迎页鲸鱼渲染器与图集，构建保留源码摘要和许可证。

## 公开账号页外观槽位

登录、注册、系统准备和账号页由本插件渲染。宽屏登录卡片等宽分栏，680px 及以下使用单栏。账号表单、密码显隐、找回提示、校验、提交和跳转均由认证插件维护。主题不参与认证。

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

默认登录页只提供本地账号密码入口。外部登录需要受信接入方通过 `authentication.providers` 注册校验方法并提供相应登录流程。外观声明只负责展示，不能签发身份。`id` 以小写英文字母开头，限 32 位小写字母、数字、下划线及连字符。名称和标签不能为空，禁止控制字符和尖括号。色值为六位十六进制，如 `#1a5b91`。

图片由提供方公开发布为同源匿名静态资源，使用以单个斜杠开头的站内路径，最长 256 字符。目录名只用英文字母、数字、下划线或连字符，文件名可含点分隔的版本号。允许 PNG、SVG、WebP、AVIF、JPEG、JPG、ICO 和 GIF。禁止链接参数、锚点、路径转义及 `/auth/`、`/api/`、`/plugins/`、`/system/` 下的地址。系统开启减少动态效果时，关闭内置漂移动效。使用自身带动画的图片时需另提供静态 `still`。

事件不传递请求、身份、输入内容和凭据。槽位不接受额外字段、布局、脚本、HTML、跳转链接或外部样式表。

## Model Experience

本包不新增模型工具、提示词或模型调用，不改变 token 与 KV 缓存。账号审批、授权角色及权限扩大均为用户操作，不提供 Agent 自动批准入口。
