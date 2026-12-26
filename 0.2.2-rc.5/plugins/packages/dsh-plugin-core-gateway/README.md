# 账号接入网关

`dsh-plugin-core-gateway` 负责 Web、WebSocket、原生连接和资源访问策略。登录、口令、账号和会话由 `dsh-plugin-core-authentication` 维护。业务插件按自己的权限检查具体操作和数据归属。

## 接入方式

企业 Web 同时启用网关与认证包。Cordis 将官方 Connection 隔离到 `account-carrier`，保留传输注册表，阻止原版令牌入口接管 HTTP。官方 WebServer 在 `account-web-carrier` 内独占监听端口，业务插件通过网关注册路由。网关通过公开的 `userAuth` 服务校验来源及登录 Cookie。缺少认证服务时拒绝请求。

RC 的 WebServer 没有路由准入事件。网关按当前 `webServer` 作用域发布 `webserver/request`、`webserver/authorize` 和 `webserver/upgrade`。未声明 `auth` 的路由需要登录，`/plugins` 下的路由即使声明匿名也需要登录。显式拒绝策略同时约束 HTTP 和进程内读取。WebSocket 和多个标签页共享登录身份，单条连接关闭不注销账号。注销或撤权时关闭对应会话的请求流和升级连接。

网关的 `cordis.patch.yml` 声明启动顺序。监听器等待 `authNativeCarrier`，Web 运行时等待 `access.authorize`、`platform.sessionOwnership` 和 `monitoring.events`。认证和监控需要先向监听器注册路由，不能让监听器反过来等待这些服务。

| 入口 | 职责 |
|---|---|
| `native-webserver` | 对原生服务和 `/plugins` 的 HTTP、升级连接执行准入，注销后断开未完成请求与连接 |
| `native-web-carrier` | 向网关提供隔离的官方 WebServer 作用域 |
| `native-carrier` | 向账户连接提供隔离的官方连接作用域 |
| `native-connection` | 按当前 Peer 渲染首页，转发 API 和原生交互，向已登录账号提供 `/auth/account-interactions.js` |
| `native-access` | 为官方 `remoteAccess` 提供按账号及资源计算的 `dshAccount` 策略 |

## 源码目录

- `src/` 保留包入口、`native-*` 公开子路径和多个入口共用的 `authentication.ts` 服务契约。`index.ts` 与 `native-access.ts` 导出同一套策略。
- `src/access/` 定义角色和动作、检查归属服务是否可用并跟踪授权变化。`roles.ts` 声明的交互订阅动作同时供交互处理器使用。
- `src/connection/` 处理账号交互转发、资源读取及 HTTP 响应。浏览器脚本仍在 `public/account-interactions.js`，由 `native-connection.ts` 加载。

## 资源授权

`native-access` 依赖 `userAuth` 和官方 `remoteAccess`，注册 `dshAccount` 策略。服务端核实登录会话和账号身份，按当前服务及权限计算授权。缺少归属服务时，管理员也无法访问任何工作区或会话。

| 可选服务 | 开放条件 |
|---|---|
| `platform.workspaceOwnership` | `accountScopedReads` 为真时仅显示 `workspaceIds(accountId)` 中的工作区。`accountScopedWrites` 额外允许创建和管理。 |
| `platform.sessionOwnership` | `accountScopedReads` 为真时按 `sessionIds(accountId)` 授权历史，子会话只读且须匹配直接父会话。`accountScopedCreates` 额外允许创建会话、发送消息和执行命令。 |
| `platform.workspaceExecution` | 项目会话还需执行作用域、Agent 执行服务和官方终端控制器全部就绪才开放终端。 |

读取标志仅由已接管官方接口并能按账号过滤结果的控制器启用。工作区和会话分别判断，服务挂载、撤回、归属变化及登录撤销均刷新授权。只有会话历史可读时，用户仍可浏览自己的记录，无法通过会话命令启动执行。

本人会话支持原版的 `/compact`、`/feedback`、`/goal`、`/permission` 和 `/plan` 文本命令。权限按实际会话 ID 检查，由原版命令处理输入和会话状态。

Office 预览由 `platform.officePreviewAvailability` 的 `{available:true}` 就绪状态启用。当前已认证且可访问自己系统的账号可读取全局 `officeKit/generation`；`officeKit/render` 只授予本账号拥有的会话，官方调用参数 `workspaceFileScopeId` 仍按会话资源校验。管理员不因此取得其他账号的预览权限。不授予全局渲染、转换或引擎管理操作；Office 服务挂载、撤回、会话归属变化及登录撤权会刷新原生授权。文件读取和转换仍由对应能力所有者执行，网关不读取文件、转换文档或修改执行环境。

## 验证

在插件目录运行 `pnpm test`。测试覆盖工作区和会话归属、只读子会话、轨迹及会话撤销。完整边界见 [原生接口授权清单](owner-coverage.md)。

网关在交互流建立后通过可选服务 `monitoring.events` 报告上游异常、用户流异常或队列溢出。请求准入和建立阶段由 HTTP 入口记录。正常关闭、取消以及浏览器重连不推断成故障或恢复。事件不携带交互帧、令牌和底层异常文本。
