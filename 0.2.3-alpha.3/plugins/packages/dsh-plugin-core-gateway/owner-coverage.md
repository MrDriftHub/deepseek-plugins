# Web 账号如何接入原版 `owner` 接口

本表说明 Harness `0.2.3-alpha.3` 中请求、事件和独立路由的访问边界。部署启用了哪些插件，以 Web Profile 的实际装配为准。接入新的操作时先核对[授权策略](src/native-access.ts)、[账号交互](src/connection/account-interactions.ts)和[资源读取](src/connection/account-resource-reads.ts)，用不同账号验证目标资源的可见范围。

中央账号由 `userAuth.identityOf` 确认，会话归属取自 `dsh-plugin-core-workspace` 的 `platform.sessionOwnership`。标准 RPC 和有资源声明的事件由原版 Gateway 执行其账号授权，专门接入的只读路由在调用原版处理器前后复核。会话事件的 `owner` 连接以及只读路由的 `owner` 执行身份都留在中央进程内。账号退出时关联请求失效，专门接入的读取结果使用 `no-store`。

## 标准 Gateway 请求

各请求按会话、工作区或平台能力分别授权。读取工作区及会话历史分别要求对应的归属服务声明 `accountScopedReads`。只有在 `accountScopedCreates` 为真时才授予发送消息、执行命令和管理目标等会话写权限。原版同名服务被企业包替代时，以实际装配和相应账号感知入口为准。

| 命名空间 | 请求 | 状态 | 授权或限制 |
| --- | --- | --- | --- |
| `account` | `cancelSignIn`、`getBalance`、`getNotificationContent`、`getNotifications`、`getProfile`、`getState`、`hasRunningAccountTasks`、`reportNotificationEvent`、`signOut`、`startSignIn`、`watch`、`watchExpiry` | 保留平台边界 | 原版 DeepSeek 账号是进程共享的外部身份。登录、账单和通知没有企业账号归属。 |
| `agentPresets` | `list`、`select` | 账号授权 | 沿用现有的动作与资源授权。 |
| `agentPresets` | `read` | 缺少脱敏视图 | 返回原始装配 YAML，包括配置值和表达式。 |
| `agentTeams` | `setEnabled` | 账号授权 | 只限账号所属的会话。 |
| `commands` | `execute`、`list` | 账号授权 | 沿用现有的动作与资源授权。 |
| `credentials` | `describe`、`set`、`unset` | 保留平台边界 | 参数为任意合法宿主凭据引用，原接口无所有者或业务范围。模型设置有独立受控入口。 |
| `directoryPicker` | `createDirectory`、`list` | 账号授权 | 沿用现有的动作与资源授权。 |
| `directoryPicker` | `pick` | 宿主桌面能力 | 打开服务端系统选择器。企业界面已有账号范围内的目录浏览和创建。 |
| `dynamicCordisRunner` | `getClientCode`、`inventory`、`invoke`、`reportClientGuardFailure`、`reportRenderFailure`、`resolveInspectQuery`、`resolveRequestRun`、`runHostHalf`、`settleUserRun`、`stopFromPanel`、`syncInspectManifest`、`undefineFromPanel` | 浏览器功能禁用 | 涉及中央插件注册表、运行代码或调试。当前禁用 `preset-cordis`、`cordis-client-runner`、`ui-cordis`。 |
| `fileReferences` | `list` | 缺少账号执行作用域 | 原版搜索使用中央本地文件系统，未绑定账号 SSH 工作区。 |
| `fileUploads` | `upload` | 账号授权 | 沿用现有的动作与资源授权。 |
| `goals` | `clear`、`complete`、`create`、`edit`、`get`、`pause`、`resume` | 账号授权 | 只限账号所属的会话。 |
| `job` | `follow`、`kill`、`list` | 缺少作业级隔离 | 原版把无归属后台任务也纳入任何会话的列表和可操作集合。须校验具体作业身份并过滤输出流。 |
| `llm` | `discoverModels`、`listConfigurableProviders`、`listProviders` | 现有企业入口 | `dsh-plugin-core-models` 已提供受控中央模型管理。原版发现接口可访问调用者指定的地址，原版目录也含企业界面已过滤的共享账号路由。 |
| `mcpManager` | `probe`、`restart`、`watch` | 缺少平台操作授权 | 探测和重启针对中央 MCP 进程。没有企业账号范围，且当前未启用对应管理界面。 |
| `messageFeedback` | `delete`、`list`、`put` | 账号授权 | 只限账号所属的会话。 |
| `officeKit` | `generation`、`render` | 账号授权 | 沿用现有的动作与资源授权。 |
| `permissionPresets` | `catalog` | 账号授权 | 沿用现有的动作与资源授权。 |
| `pluginInventory` | `list` | 关闭 | 账号不读取宿主插件清单。 |
| `pluginManager` | `cancelInstall`、`inspect`、`installBundle`、`listBundles`、`listPlugins`、`listVersions`、`readBundleDetail`、`registries`、`removeBundle`、`setBundleEnabled`、`setPluginEnabled`、`updateBundle`、`waitForInstall` | 关闭 | 通过 Web Profile 离线维护插件。 |
| `pluginManager` | `listVersionExemptions`、`setVersionExemption` | 平台兼容策略 | 企业管理不开放运行时版本豁免策略。 |
| `productAnalytics` | `enabled`、`report`、`watchPolicy` | 保留平台边界 | 涉及进程共享的遥测开关及外部报告，缺少企业账号级同意和路由。 |
| `remoteAccess` | `follow` | 原版内置 | Gateway 自动允许权限快照订阅，输出由当前账号策略生成。 |
| `session` | `attachment`、`cancel`、`control`、`create`、`events`、`follow`、`list`、`modelCatalog`、`projections`、`prompt`、`rename`、`selectModel` | 账号授权 | 沿用现有的动作与资源授权。 |
| `session` | `follow`、`page`、`events`、`projections` | 子智能体历史只读 | 按 `platform.sessionOwnership.subagentHistory` 校验账号，带地址的请求须匹配直接父子关系。 |
| `session` | `canOpenWorkspacePath` | 宿主桌面能力 | 检测中央宿主机桌面。 |
| `session` | `fork` | 缺少新会话归属写入 | 检查源会话不足以登记复制出的会话和执行作用域。 |
| `session` | `initializeDefaultModel` | 现有企业入口 | 原版会改写中央默认模型为共享外部账号模型。企业默认由 `dsh-plugin-core-models` 管理。 |
| `session` | `observeEvent`、`observeProjections`、`page`、`updateQueue` | 账号授权 | 只限账号所属的会话。 |
| `session` | `observeState`、`state` | 缺少企业提交检查点 | 原版包含当前队列、运行时游标和状态，尚未通过企业已提交状态投影。 |
| `session` | `openWorkspacePath` | 宿主桌面能力 | 打开中央宿主机路径，缺少账号 SSH 语义。 |
| `session` | `search` | 缺少账号级搜索边界 | 全局搜索和截断完成后才按账号过滤，分页标记和名额仍受其他账号数据影响。 |
| `session` | `wait` | 缺少企业提交检查点 | 原版等待并读取运行中的会话消息，未走企业已提交状态检查点。 |
| `session` | `workspacePathApplications` | 宿主桌面能力 | 按中央宿主机路径查询桌面应用，缺少账号 SSH 语义。 |
| `sessionFeedback` | `record` | 账号授权 | 只限账号所属的会话。 |
| `sessionReferenceResolver` | `candidates` | 缺少跨会话归属约束 | 原版从全局会话挑选候选，并返回其他会话的身份和工作目录。后续引用读取也需要重新验证归属。 |
| `settings` | `describe`、`mutate`、`replace`、`update` | 账号授权 | 沿用现有的动作与资源授权。 |
| `settings` | `openSettingsDocument` | 宿主桌面能力 | 使用中央宿主机打开平台配置文件，企业界面有已授权的配置表单。 |
| `skills` | `list` | 账号授权 | 沿用现有的动作与资源授权。 |
| `subagents` | `interruptByUser`、`prompt` | 未授予操作权限 | 子智能体历史只读，不允许通过历史查看入口唤醒或中断任务。 |
| `terminal` | `attach`、`close`、`create`、`environment`、`list`、`rename`、`retain`、`shells`、`watch` | 账号授权 | 沿用现有的动作与资源授权。 |
| `toolResults` | `availability`、`watch` | 未开放 | 监控中心使用独立只读接口。 |
| `userQuestions` | `answer`、`attachWait` | 账号授权 | 沿用现有的动作与资源授权。 |
| `web` | `listProviders` | 账号授权 | 管理员设置读取权限。 |
| `workspace` | `archiveSession`、`create`、`delete`、`follow`、`initializeDefault`、`insertBefore`、`insertSessionBefore`、`pinSession`、`rename`、`unarchiveSession`、`unpinSession` | 账号授权 | 沿用现有的动作与资源授权。 |
| `workspaceFiles` | `changes`、`list`、`read`、`readBytes`、`search`、`stat` | 账号授权 | 沿用现有的动作与资源授权。 |

## 原版转发事件

| 事件 | 处理 |
| --- | --- |
| `user-questions/request` | 原版提问和计划审阅共用现有会话交互通道。 |
| `approval/request` | 可从原版交互通道接收。在当前企业 Profile，工具执行审批由 `dsh-plugin-core-workspace` 优先接管，使用按账号和会话授权的 `/session-approvals/v1`。 |
| `api-session/added` | 现有会话资源授权。 |
| `api-session/activity`、`api-session/error`、`api-session/removed`、`api-session/status` | 新增到现有会话资源授权，由原版 Gateway 投递给所属账号。 |
| `agent-preset/selected`、`goal/activation-changed` | 原版按全局通知声明。网关按发布包的事件参数识别会话并复核归属，再投递给该会话的账号。 |
| `commands/change`、`permission-presets/catalog-changed` | 现有命令和权限预设目录刷新。 |
| `settings/document-updated`、`web/providers-changed` | 管理员设置可读权限。 |
| `llm/adapters-updated`、`llm/models-updated` | 通过模型目录权限，用于刷新模型和适配器列表。 |
| `schedule/changed` | 保留企业自动化入口和现有角色授权。 |
| `plugin-manager/changed` | 用于刷新原版技能目录。原版负载仅有变更类别。 |
| `plugin-manager/install-log`、`plugin-manager/install-state`、`plugin-manager/update-state` | 不向账号分发。原版通知缺少发起登录的账号边界。 |
| `credentials/record-updated`、`credentials/reference-updated` | 携带全局凭据键或引用名，缺少可复用的业务资源范围。 |
| `deepseek-account/session-expired`、`deepseek-account/model-sign-in-required` | 上游登录状态是中央实例共享状态，缺少对应的企业账号或会话。 |
| `cordis/request-run`、`cordis/request-run-resolved`、`cordis/dynamic-package`、`cordis/dynamic-retract`、`cordis/inspect-query`、`cordis/inspect-query-resolved` | 当前企业装配禁用浏览器创建和检查入口，Host 描述符仍存在。事件涉及中央注册表和插件运行，其中部分响应只有请求 ID，没有账号归属。 |
| `plugin-market/changed` | 当前 Web Profile 未启用原版市场入口。全局插件变更由现有平台管理提供。 |

## 独立路由和传输

| 原版请求 | 处理 |
| --- | --- |
| `GET/HEAD /api/session.markdown` | 只读取一个已校验的会话。调用原版 Markdown 导出，保留响应格式。 |
| `GET /api/changes.summary`、`GET /api/changes.diff` | 校验会话和记录序号，再读取该会话已有的记录。差异读取还要求具体记录索引。没有记录时维持原版行为。 |
| `GET /api/plugin-manager/detail-file` | 不为账号代理插件说明资源。 |
| `GET/HEAD /api/session.export` | Web 原版 ZIP 入口提交 `includeDescendants=true`。归档会递归读取派生会话和附件，原版处理器缺少可插入的逐会话归属校验。不能仅凭根会话归属放行。 |
| `POST /api/session/uploadFileBinary`、企业附件下载 | 现有企业附件接入在业务读写期间绑定账号和会话权限。 |
| `GET/HEAD /api/file` | 原版直接读取宿主文件路径，路由缺少可信会话身份和账号 SSH 执行作用域。 |
| `GET /api/present.host`、`GET/POST /api/present.open`、`GET/POST /api/changes.open` | 原版围绕中央宿主机桌面和本地路径，企业工作区位于账号 SSH 执行环境。现有路由缺少等价的账号级桌面动作。 |
| `/open-in-app/apps`、`/open-in-app/icon/*`、`/open-in-app/open` | 容器发布版通过 `connection.requestRejection` 走连接准入。实际打开动作面向宿主桌面和本地文件，与账号 SSH 工作区不同。 |
| `/api/remote.mux`、`$events/result` | 保留原版会话流与现有账号交互答复接入。普通流由原版资源授权处理。 |
| `/plugins` 模块资源、`/plugins/events`、条件性的 OAuth 回调、企业各专用 HTTP 入口 | 分别由现有账号认证、插件热更新或 OAuth 状态验证接管。 |
