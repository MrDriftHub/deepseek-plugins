# 用户环境

中央服务保存账号的工作区和会话归属。固定部署管理员 UUID 使用执行机 root、`/root/default` 工作区及 root 项目执行权限。其余账号的目录取认证系统确认的登录名，例如 `codex` 使用 `/home/codex/default`，默认工作区显示为 `codex`。SSH 内部继续使用按账号 ID 稳定推导的独立非 root Linux 用户，目录由该账号的受管 UID 拥有。普通成员提升为平台管理员后，仍使用原非 root 用户和目录。

发布包的 Cordis patch 在官方 Web Profile 加载中央工作区、会话、执行、附件授权、审批、任务调度与账号生命周期组件。与用户认证及选定的中央持久化和附件提供方安装在同一 Profile。

| 配置项 | 含义 |
| --- | --- |
| `DSH_EXECUTION_MEMBER_HOST` | 普通账号的项目执行机在中央服务 OpenSSH 配置中的别名，不带用户名。插件指定账号对应的非 root 用户。 |
| `DSH_EXECUTION_ADMINISTRATOR_HOST` | 固定部署管理员的 root 执行机别名，不带用户名。也用于首次建号和账号生命周期的独立维护连接。 |
| `DSH_EXECUTION_HELPER`、`DSH_EXECUTION_HELPER_SHA256` | 执行机上的官方 SSH helper 绝对路径和校验值。 |
| `DSH_EXECUTION_NODE` | helper 是 Node 脚本时使用的执行机 Node 路径。 |
| `DSH_EXECUTION_PTC_BOOTSTRAP`、`DSH_EXECUTION_PTC_BOOTSTRAP_SHA256` | 脚本模式下，执行机上匹配本版的 PTC 启动文件绝对路径及校验值。启用时两项一起配置。 |
| `DSH_EXECUTION_AUTHORIZED_KEYS_SOURCE`、`DSH_EXECUTION_AUTHORIZED_KEYS_DIRECTORY` | 启用首登自动建号时，指定执行机上的受管公钥及其按成员分配的目录。两项一起配置。 |
| `DSH_EXECUTION_ARCHIVE_DIRECTORY` | 执行机上保存已删除成员 home 的专用绝对目录，由 root 拥有，权限为 `0700`。启用后处理已提交的账号删除归档。 |

`DSH_AUTH_DEPLOYMENT_ADMIN_ID` 由用户认证使用同一固定 UUID。`DSH_PERSISTENCE_BACKEND` 选择中央工作区与会话状态的数据库。

## 中央 Agent 的 SSH 执行作用域

`openSshExecutionScope` 接收中央服务确认的账号身份和运维登记的 SSH 目标。部署组合提供官方 `dsh-ssh`、`dsh-fs-ssh`、`dsh-subprocess-ssh`、`dsh-sandbox-ssh` 和 `dsh-bash-sandbox`。中央执行入口通过返回的 Cordis 作用域使用该账号的 SSH 文件、进程和终端提供方。已知主机和 SSH 公钥由 OpenSSH 运维配置管理。

归档的 `central-execution` 组件提供 `ctx.userExecution`。会话创建或恢复入口先核对已认证账号和会话归属，再在官方 `Agent.setup` 回调中调用 `bind(agent, accountId, scope)`。绑定会在 Agent 销毁时释放。

原生工具策略通过后，`tools/execute` 将已绑定的账号作用域传入工具执行过程。工具适配器用 `provider('fs')`、`provider('subprocess')`、`provider('sandbox')` 或 `provider('shell')` 取得对应提供方。直接操作可在校验账号与目标 Agent 后调用 `provider(key, agent)`。缺少绑定、已销毁的作用域和工具内跨 Agent 调用都会被拒绝。

交付镜像通过 `platform.subagentExecution.v1` 接入官方子 Agent 的创建、恢复和唤醒。子 Agent 使用各自的执行绑定，共用已验证主会话的账户 SSH 连接，初始目录须在该会话的工作区内。子 Agent 的工具审批显示在所属主会话。撤销账号时先排空派生运行，再关闭主会话的连接。升级已有部署时需同时更新本版镜像与插件归档。

Web 查看子智能体历史时，中央服务根据官方会话头的父子关系追溯到已确认归属的主会话。`platform.sessionOwnership.v1.subagentHistory` 只提供当前账号可读的子会话与直接父会话 ID。打开历史不会启动子智能体，也不授予发送消息、中断、文件或终端权限。缺少上级会话、归属冲突或主会话已删除时拒绝读取。

企业 Profile 为此入口设置 `officialProviders: true` 时，原生 Bash、文件工具、工作目录和交互终端可以沿用官方实现。Profile 在这些消费者所在的配置作用域内停用本地 `fs`、`shell`、`subprocess`、`sandbox` 提供方，由适配器提供同名服务。适配器沿用 `sandboxPolicy` 的默认模式。工具调用和原生目录校验携带绑定的 Agent，终端控制器从已经授权的 Agent 上下文选取提供方。缺少账号作用域的独立 HTTP 文件请求需要自己的授权和文件入口。

Debian helper 提供真实的 Shell 和路径，当前会话授权及工作目录检查由原生终端接口负责，实际启动仍由该会话的 SSH 连接完成。探测结果只存于连接内存。取消或断线后，操作按连接错误处理，其他账号和会话的连接各自独立。

目标账号与已认证账号必须匹配。仅 `DSH_AUTH_DEPLOYMENT_ADMIN_ID` 固定 UUID 对应的部署管理员使用 `root@<DSH_EXECUTION_ADMINISTRATOR_HOST>` 和 `/root/default`。其余账号使用受管非 root SSH 用户，工作目录为 `/home/{登录名}/default`；平台管理员角色不参与 Linux 身份选择。登录名通过 `userAuth.authorizeUser(id, 'system.self.access')` 的服务端身份读取，严格校验为单一目录段，不接收浏览器指定路径或用户名，也不回退到账号 UUID。关闭作用域会释放其 SSH 连接和提供方。

企业 Profile 加载 `dsh-plugin-user-environment/workspace-execution` 后发布 `platform.workspaceExecution.v1`，包括服务端 `identity(accountId)` 和授权后的执行范围。配置包含普通账号的 OpenSSH 别名 `memberHost`、部署管理员及维护操作的 `administratorHost`、远端 `helper` 及 `helperHash`，脚本形式的 helper 还需填写 `nodeExecutable`。部署管理员由认证插件共用的 `DSH_AUTH_DEPLOYMENT_ADMIN_ID` 固定 UUID 识别。启用 `memberProvisioning` 后，普通账号首次初始化工作区时，中央先持久保存账号与登录名绑定，再使用短时 root SSH 维护连接准备受管 Unix 用户、`/home/{登录名}` 私有 home 和登录公钥，随后用账号自己的非 root SSH 身份创建和校验 `default` 目录。遇到已有无关目录、passwd home 不匹配、错误 UID 或权限时明确拒绝，不接管、移动或修复旧目录。部署管理员不创建成员身份，只校验 root 并准备 `/root/default`。维护作用域独立于部署管理员的 root 项目作用域，维护作用域不能绑定到 Agent。`authorizedKeysSource` 指向执行机上的受管公钥文件，`authorizedKeysDirectory` 对应 sshd 的 `AuthorizedKeysFile` 中 `%u` 的父目录。执行机预建该目录并设为 `root:0755`。已记录会话的账号不自动重建 home。工作区操作使用归还后即关闭的 SSH 租约，中央 Agent 按自己的生命周期打开执行作用域。

### 原生工作区与会话接口

`central-session-state` 在所选中央数据库保存账号、工作区与会话的归属，发布 `platform.sessionOwnership.v1`。`central-workspace-controller` 通过 SSH 作用域校验目录并发布 `platform.workspaceOwnership.v1`。`central-session-controller` 消费这些状态，为已验证账号在自己的工作区创建会话，历史记录由启用的中央 `sessionPersistence` 保存。

启用可选服务 `platform.ordinaryChat.v1` 时，登录用户可通过原生 `session/create` 发起普通会话。请求省略工作区、目录和会话 ID，平台生成会话 ID 并通过 `platform.workspaceOwnership.v1.ensureAccountHome` 校验或初始化账号主目录。会话记录归属该账号，标记为 `kind: ordinary`，不登记工作区。`platform.sessionOwnership.v1.isOrdinarySession(accountId, sessionId)` 可核对归属。普通会话的文件访问和预览限制在该账号的会话目录，禁止开启终端和派生执行。服务停用后保留历史，拒绝恢复普通会话的写入和执行。

工作区重命名、移除、排序和会话顺序写入当前账号的中央工作区记录。记录保留稳定登录名，`platform.workspaceOwnership.v1.accountHome(accountId)` 向受信生命周期消费者提供已绑定目录，账号删除后仍可核对归档目标。登录名与持久绑定不符时拒绝执行。会话固定和归档沿用官方工作区服务保存的状态及其活动检查，收据和订阅只返回当前账号的数据。移除工作区登记会保留 Linux 目录、账号绑定、首次创建标记和会话记录。原账号可以继续打开历史会话，重新登记同一目录后可在工作区中找回这些会话。

侧栏「新建工作区」使用官方目录浏览器。「主目录」从当前账号的 SSH home 开始，目录列表、新建子目录和符号链接解析都限制在该 home 内。认证插件在 `platform.directoryPickerAvailability.v1` 就绪后开放目录浏览和创建接口。

登录用户从中央模型目录选择模型，选择只写入当前会话。发送消息时，控制器先校验会话归属和执行作用域。官方会话日志提交到当前代次的持久化提供方后，控制器才确认输入并发布对应的队列增量。纯文本提交独立于附件提供方。SSH 断线时中断当前回合，保留待处理输入。重连校验原账号和目录后为同一个 Agent 重新绑定执行范围。

原版 CLI 收到正常停机信号时，用户环境用中央存储记下各会话尚未开始的队列项。重启后，从官方会话日志核对相同的消息 ID 和队列位置，并重新校验账号授权、工作区及会话归属，再恢复队列。已开始且因停机结果未知的任务保留中断记录，由用户决定是否重试。已主动移除的任务和已归档的会话不会恢复执行。

企业 Profile 停用原版 `schedule` Host 行并装配 `dsh-plugin-user-environment/central-schedule`。官方自动化页面、Typert 协议和时间规则由企业服务复用。企业服务使用自己的中央 `storageDomain` 保存任务和投递意图，先保留目标会话与原版消息标识，再提交会话日志和回执。重启后按同一标识补齐投递。同一会话同时到期的周期任务共用一条提醒。任务归属与执行目标在服务端校验，入口由 `platform.scheduleAvailability.v1` 的就绪状态和 `feature.automation` 决定。

企业 Profile 加载 `dsh-plugin-user-environment` ，将官方工具审批委托给有权访问该会话的账号。中央保留待审批状态并执行一次性答复，浏览器沿用原版会话审批卡。自动授权审查由中央加载官方 `@deepseek-ai/dsh-experimental-auto-review`，工具经过审核后仍在原会话绑定的 SSH 账号下执行。

`attachment-scope` 在原生连接通过认证后核对当前账号与会话归属，保留官方流式文件和图片上传的会话凭据。图片读取复用 `session/attachment`。普通附件下载由 `GET /api/session/downloadFileBinary` 提供，参数为会话 ID 和持久附件引用的 `attachmentId`、`bytes`、`name`，下载前校验账号与会话。工作区文件预览属于独立的执行机文件访问。

智能体读取普通会话附件时，用户环境经已绑定的 SSH 执行身份接收中央附件字节流。接收端校验长度和 SHA-256 后原子发布到工作区的 `.dsh/attachment-inputs`，供该会话工具读取。原版模型投影仅拿到本次已授权并准备好的 Debian 路径。中央附件引用继续保存在会话日志，重连后按引用恢复派生文件。

`account-workspace-files` 通过官方 `workspaceFiles` 协议，从本人会话读取当前账号 SSH 主目录内的文件，包括项目目录之外的技能文件。相对路径和工作区搜索仍以会话目录为起点。浏览器按请求取得短期 SSH 作用域，Debian 读取器以固定文件句柄校验路径和读取范围。附件输入缓存由会话附件能力处理。工作区搜索使用执行机上的 `rg`，文件变更通知使用可取消的轮询。

`account-office-preview` 保留原版右侧 Office 预览和 Typert 接口。中央服务复用原版 OfficeKit 及其渲染配置，将 PDF 返回给浏览器。文件读取按会话归属在该账号的 Debian 主目录内执行，沿用固定句柄读取。在排队、读取和转换后核对路径和文件版本，账号撤权时取消请求。转换沿用 OfficeKit 的大小、并发和超时设置。认证插件通过 `platform.officePreviewAvailability.v1` 开放版本查询和自有会话的预览。

原版 Profile 的 `workspace-controller` 和 `session-controller` 装配项同时提供浏览器模块。启用账号专用控制器时，使用 `isolate: { typert: true }` 隔离被替换的官方服务端入口，保留原版浏览器模块。新建会话、窗口刷新后的冷会话恢复和附件上传分别验收。

## 账号停用、恢复与归档

中央认证提交账号停用或删除后，用户环境重新读取公开的 `platform.accountLifecycle.v1` 状态。中央通过所属会话的官方 Agent 句柄停止受影响账号的运行，并释放它的 SSH 作用域。重新授权后可以恢复原会话。角色或全局模型配置变化不会回收仍有执行权限的账号作用域。

打开已有会话时使用同一个账号 UUID、会话 ID 和已登记的 Linux 目录。执行环境暂时失败时，当前会话保留历史和草稿，并通过 Toast 提供「重试」。重试会重新建立原会话的 SSH 执行作用域。已有会话记录但原目录已丢失的账号需要恢复该目录，再重试。

配置归档目录后，只有认证数据库中的普通账号删除凭据可以触发归档。系统核对原 Linux 身份及 home，使用 Node 将原目录原子移到同一文件系统的 `/home/.dsh-retired`。该隔离区由 root 管理。确认原 UID 的进程退出后，系统制作并验证归档，再移除该 Linux 账号和已隔离目录。失败后保留隔离数据或已落盘的归档，重试继续未完成的阶段。可执行 helper 默认使用执行机的 `/usr/bin/node`。脚本 helper 共用 `DSH_EXECUTION_NODE`。

归档从成功时保留 30 天，到期核对原记录与哈希后清理。部署管理员账号和 `/root` 排除在删除归档处理范围之外。归档与清理仍使用不能绑定到 Agent 的独立 root 维护作用域。未配置归档目录时，认证仍会撤销账号访问，Linux home 等待配置后处理。

### 会话永久删除

`DSH_SESSION_DELETION_ENABLED=true` 用于采用 PostgreSQL 会话持久化和原版内存正文索引的 Web Profile。此装配通过原版公开的投影缓存领域契约接管缓存句柄，保留原版缓存的读取与写入。会话删除时仅移除该会话的检查点，已存在的其他检查点可继续使用。启用了持久化正文索引的 Profile 需要索引提供方先支持按会话清理。

已登录页面通过公开的 `webserver/index-inject` 接收 `DSH_SESSION_DELETION_V1`，其中的 `available` 表示服务当前是否支持永久删除。`GET /session-deletion/v1` 仍可探测这一状态，删除请求始终重新核对身份、权限和目标会话。

同源 `/session-deletion/v1` 由账号会话控制器提供，使用已有登录身份和会话归属。仅接受已归档、无运行活动、无派生会话的目标。执行在中央服务，先持久化删除状态并撤销目标的普通访问，等待会话持有者释放，再通过当前会话持久化提供方的版本化能力清除日志。投影缓存通过同一存储领域的写队列清理目标检查点，并对正在删除或已删除的会话阻止迟到的缓存写入。账号工作区服务清理展示顺序，原版工作区注册表清理归档和置顶标记。收尾失败保留进度，重启后继续。删除结果只对发起账号可见。个人 SSH 文件保留，附件对象由附件提供方保存，引用核验及回收是独立能力。
