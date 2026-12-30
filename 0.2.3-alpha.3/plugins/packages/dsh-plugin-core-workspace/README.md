# 账号工作区

管理当前账号可见的工作区、会话和工具调用。授权以 `userAuth` 的服务端身份为准，会话和工作区归属由 PostgreSQL 持久化。

## 核心服务

| 服务 | 责任 |
| --- | --- |
| `platform.workspaceOwnership` | 工作区归属、列表、主目录和写入能力 |
| `platform.sessionOwnership` | 主会话归属、子会话只读历史和创建能力 |
| `platform.attachmentScope` | 校验会话和当前连接后授予短期附件访问 |
| `platform.subagentExecution` | 将受信子智能体绑定到已授权的主会话 |
| `userExecution` | 将工具请求路由到当前 Agent 的执行作用域 |

工作区服务通过 `platform.workspaceExecution` 获取执行能力。未加载执行插件时，仍可读取已授权的工作区和历史会话，创建、终端、文件操作和调度停用。多用户模式不会回退到 Web 主机执行。官方单机模式可沿用原版 Profile。

会话的创建、复用、消息提交、手工改名、归档、取消归档、永久删除，以及自动化任务的增删改和投递，均通过可选服务 `monitoring.events` 记录主体、资源 ID、入口和结果。申请复用后实际新建的记录关联原 ID。自动化预留的新会话单独标明来源，投递成功表示回执已保存，不代表模型执行完成。

普通对话和工作区对话分别复用同一账号、同一工作区及路径、同一智能体预设下的空白主会话。服务端优先核验客户端提供的 ID，再按创建时间从新到旧核对同范围候选。仅接受空日志或初始权限、沙箱和审批三条记录，允许末尾有一次普通恢复标记。子会话、已派生子线程、归档、置顶、在途输入、未完成任务和已有操作的会话均不复用。自动化预留 ID 走独立创建流程。复用不清空或改写会话历史。

仅对已校验归属、本次新入队并确认持久化的用户输入，向监控中心传递显式文本、投递模式、附件数量和接收回执供审计。以会话 ID 和可用的提问 ID 关联模型调用。依据现有会话投影与待处理队列识别首次用户输入。幂等重放、续跑、拒绝、失败不附正文，不采集附件、会话标题、目录或任务提示词。永久删除会话同时校验 `archive.view`、`archive.view.archived`、会话归属和归档状态。

## 目录

`account/` 负责账号生命周期，`workspace/` 和 `session/` 负责归属与控制器，`execution/` 负责执行绑定及服务接口。`files/`、`attachments/`、`approvals/`、`schedule/` 和 `client/` 各自保存业务实现。

## Agent 执行

归档的 `central-execution` 组件提供 `ctx.userExecution`。会话创建或恢复入口先核对已认证账号和会话归属，再在官方 `Agent.setup` 回调中调用 `bind(agent, accountId, scope)`。绑定会在 Agent 销毁时释放。

原生工具策略通过后，`tools/execute` 将已绑定的账号作用域传入工具执行过程。工具适配器用 `provider('fs')`、`provider('subprocess')`、`provider('sandbox')` 或 `provider('shell')` 取得对应提供方。直接操作可在校验账号与目标 Agent 后调用 `provider(key, agent)`。缺少绑定、已销毁的作用域和工具内跨 Agent 调用都会被拒绝。

交付镜像通过 `platform.subagentExecution` 接入官方子 Agent 的创建、恢复和唤醒。子 Agent 使用各自的执行绑定，共用已验证主会话的账户 SSH 连接，初始目录须在该会话的工作区内。子 Agent 的工具审批显示在所属主会话。撤销账号时先排空派生运行，再关闭主会话的连接。升级已有部署时需同时更新本版镜像与插件归档。

工具及审计通过 `platform.sessionOwnership.accountOfToolSession(id)` 获取活动子会话所属账号。服务同时核验执行绑定、工作区主会话和宿主父子关系。它不改变 `accountOfSession` 的范围，不能用于远程会话授权。

Web 查看子智能体历史时，中央服务根据官方会话头的父子关系追溯到已确认归属的主会话。`platform.sessionOwnership.subagentHistory` 只提供当前账号可读的子会话与直接父会话 ID。打开历史不会启动子智能体，也不授予发送消息、中断、文件或终端权限。缺少上级会话、归属冲突或主会话已删除时拒绝读取。

企业 Profile 为此入口设置 `officialProviders: true` 时，原生 Bash、文件工具、工作目录和交互终端可以沿用官方实现。Profile 在这些消费者所在的配置作用域内停用本地 `fs`、`shell`、`subprocess`、`sandbox` 提供方，由适配器提供同名服务。适配器沿用 `sandboxPolicy` 的默认模式。工具调用和原生目录校验携带绑定的 Agent，终端控制器从已经授权的 Agent 上下文选取提供方。缺少账号作用域的独立 HTTP 文件请求需要自己的授权和文件入口。

## 原生工作区与会话接口

`central-session-state` 在所选中央数据库保存账号、工作区与会话的归属，发布 `platform.sessionOwnership`。`central-workspace-controller` 通过 SSH 作用域校验目录并发布 `platform.workspaceOwnership`。`central-session-controller` 消费这些状态，为已验证账号在自己的工作区创建会话，历史记录由启用的中央 `sessionPersistence` 保存。

启用可选服务 `platform.ordinaryChat` 时，登录用户可通过原生 `session/create` 发起普通会话。请求省略工作区、目录和会话 ID，平台生成会话 ID 并通过 `platform.workspaceOwnership.planAccountHome` 确定账号主目录。绑定会话前，使用同一条 SSH 连接校验账号身份、主目录和会话私有目录。会话记录归属该账号，标记为 `kind: ordinary`，不登记工作区。`platform.sessionOwnership.isOrdinarySession(accountId, sessionId)` 可核对归属。普通会话的文件访问和预览限制在该账号的会话目录，禁止开启终端和派生执行。服务停用后保留历史，拒绝恢复普通会话的写入和执行。

工作区重命名、移除、排序和会话顺序写入当前账号的中央工作区记录。记录保留稳定登录名，`platform.workspaceOwnership.accountHome(accountId)` 向受信生命周期消费者提供已绑定目录，账号删除后仍可核对归档目标。登录名与持久绑定不符时拒绝执行。会话固定和归档沿用官方工作区服务保存的状态及其活动检查，收据和订阅只返回当前账号的数据。移除工作区登记会保留 Linux 目录、账号绑定、首次创建标记和会话记录。原账号可以继续打开历史会话，重新登记同一目录后可在工作区中找回这些会话。

侧栏「新建工作区」使用官方目录浏览器。「主目录」从当前账号的 SSH home 开始，目录列表、新建子目录和符号链接解析都限制在该 home 内。认证插件在 `platform.directoryPickerAvailability` 就绪后开放目录浏览和创建接口。

登录用户从中央模型目录选择模型，选择只写入当前会话。发送消息时，控制器先校验会话归属和执行作用域。官方会话日志提交到当前代次的持久化提供方后，控制器才确认输入并发布对应的队列增量。纯文本提交独立于附件提供方。SSH 断线时中断当前回合，保留待处理输入。重连校验原账号和目录后为同一个 Agent 重新绑定执行范围。

原版 CLI 收到正常停机信号时，账号工作区用中央存储记下各会话尚未开始的队列项。重启后，从官方会话日志核对相同的消息 ID 和队列位置，并重新校验账号授权、工作区及会话归属，再恢复队列。已开始且因停机结果未知的任务保留中断记录，由用户决定是否重试。已主动移除的任务和已归档的会话不会恢复执行。

企业 Profile 停用原版 `schedule` Host 行并装配 `dsh-plugin-core-workspace/central-schedule`。官方自动化页面、Typert 协议和时间规则由企业服务复用。企业服务使用自己的中央 `storageDomain` 保存任务和投递意图，先保留目标会话与原版消息标识，再提交会话日志和回执。重启后按同一标识补齐投递。同一会话同时到期的周期任务共用一条提醒。任务归属与执行目标在服务端校验，入口由 `platform.scheduleAvailability` 的就绪状态决定。

企业 Profile 加载 `dsh-plugin-core-workspace` ，将官方工具审批委托给有权访问该会话的账号。中央保留待审批状态并执行一次性答复，浏览器沿用原版会话审批卡。自动授权审查由中央加载官方 `@deepseek-ai/dsh-experimental-auto-review`，工具经过审核后仍在原会话绑定的 SSH 账号下执行。

`attachment-scope` 在原生连接通过认证后核对当前账号与会话归属，保留官方流式文件和图片上传的会话凭据。图片读取复用 `session/attachment`。普通附件下载由 `GET /api/session/downloadFileBinary` 提供，参数为会话 ID 和持久附件引用的 `attachmentId`、`bytes`、`name`，下载前校验账号与会话。工作区文件预览属于独立的执行机文件访问。

模型准备历史图片时，每批只在同一账号和同一会话的授权回调内共享 SSH 连接，最多并行读取 4 张。单轮最多保留 128 张、合计 32 MiB 的原图，另有 32 MiB 供同轮同规格的图片转换结果及普通附件内容共用。超过限制的部分照常读取。普通附件每次单独建立临时映射并在使用后清理。进入模型请求前重新核验会话归属、远端权限和文件摘要。轮次结束、会话销毁或换账号后不复用，下载和工具调用不读取模型缓存。

超级管理员保留平台管理权限。工作区、终端和模型工具均按账号独立的普通 Linux 身份运行，不能使用系统 root。会话图片只在同一账号、同一会话和有效授权期间使用绑定的 SSH 连接，重新访问时校验远端文件内容。

项目会话将文件和图片分别保存到工作区的 `.session/YYYY-MM-DD HH:mm:ss/<会话摘要>/files/` 和 `images/`。时间取会话创建时的北京时间，同秒创建的会话按会话 ID 的 SHA-256 分开。文件按内容摘要命名，原文件名保留在会话引用中。

普通聊天直接将附件保存为 `~/.tmp/<会话创建目录日期>/<会话 ID>/<内容 SHA-256>.<扩展名>`。目录来自已核验的会话头。工具和预览共用此文件，跨天只允许工具额外读取当前上下文中校验通过的附件，不复制到当天目录。

工作区通过 `platform.accountFiles.withFiles` 读取和写入。Web 只在上传、图片处理或模型需要文件路径时使用临时目录，操作结束后清理。SSH 不可用时仍可读会话记录，附件无法访问。

附件服务显式依赖 `sessionPersistence`，写入前核验会话头和归属。上传接口返回 HTTP 200 但业务失败时，通过 `monitoring.events` 上报一次 `session.attachment.upload`，可按请求 ID 查询会话、失败阶段及错误。文件内容和上传凭据不进入审计记录。带附件请求的监控事件中，`session.attachment.ssh` 计至账号文件作用域就绪，`session.attachment.prepare` 记录整批图片准备时间（包含前一项），`session.model.firstChunk` 从附件准备后开始计时至适配器首个流事件，包含本地编码和上游等待。

`account-workspace-files` 通过官方 `workspaceFiles` 协议，从本人会话读取当前账号 SSH 主目录内的文件，包括项目目录之外的技能文件。相对路径和工作区搜索仍以会话目录为起点。浏览器按请求取得短期 SSH 作用域，Debian 读取器以固定文件句柄校验路径和读取范围。工作区文件列表和搜索排除 `.session`。预览历史工具链接时，按当前账号、会话目录、创建时间和会话 ID 摘要核验路径，仅解析对应附件，不开放目录浏览。工作区搜索使用执行机上的 `rg`，文件变更通知使用可取消的轮询。

右侧文件预览的刷新与文件夹按钮之间可以直接下载原件。[下载按钮](src/client/PreviewDownload.tsx) 通过 `sidebar.right.tab.document.actions` 注册，使用当前会话的 `workspaceFiles.readBytes` 读取完整文件，再交给 `fileActions.save` 下载。下载 Word 和 PowerPoint 时保留源文件格式。整文件读取沿用 `maxFileBytes` 限制，默认 32 MiB。超限或读取失败时提示原因，不保存部分内容。

`account-office-preview` 保留原版右侧 Office 预览和 Typert 接口。中央服务复用原版 OfficeKit 及其渲染配置，将 PDF 返回给浏览器。文件读取按会话归属在该账号的 Debian 主目录内执行，沿用固定句柄读取。在排队、读取和转换后核对路径和文件版本，账号撤权时取消请求。转换沿用 OfficeKit 的大小、并发和超时设置。认证插件通过 `platform.officePreviewAvailability` 开放版本查询和自有会话的预览。

原版 Profile 的 `workspace-controller` 和 `session-controller` 装配项同时提供浏览器模块。启用账号专用控制器时，使用 `isolate: { typert: true }` 隔离被替换的官方服务端入口，保留原版浏览器模块。新建会话、窗口刷新后的冷会话恢复和附件上传分别验收。

`document_render` 继续返回页面图片。`document_convert` 和 `document_recalculate` 仅在当前工具调用内将原版 OfficeKit 的会话产物交付给对应 SSH 账号。返回路径位于该会话的可写工作目录下，使用随机文件名且不覆盖已有文件。需要长期保存时请另存。主会话释放或满 24 小时后，如连接仍有效，仅清理版本未变的临时文件。只读会话不写入转换结果。

## 账号停用、恢复与归档

中央认证提交账号停用或删除后，账号工作区重新读取公开的 `platform.accountLifecycle` 状态。中央通过所属会话的官方 Agent 句柄停止受影响账号的运行，并释放它的 SSH 作用域。重新授权后可以恢复原会话。角色或全局模型配置变化不会回收仍有执行权限的账号作用域。

打开已有会话时使用同一个账号 UUID、会话 ID 和已登记的 Linux 目录。执行环境暂时失败时，当前会话保留历史和草稿，并通过 Toast 提供「重试」。重试会重新建立原会话的 SSH 执行作用域。已有会话记录但原目录已丢失的账号需要恢复该目录，再重试。

配置归档目录后，只有认证数据库中的普通账号删除凭据可以触发归档。系统核对原 Linux 身份及 home，使用系统 `rename` 将原目录原子移到同一文件系统的 `/home/.dsh-retired`。该隔离区由 root 管理。确认原 UID 的进程退出后，系统制作并验证归档，再移除该 Linux 账号和已隔离目录。失败后保留隔离数据或已落盘的归档，重试继续未完成的阶段。

归档从成功时保留 30 天，到期核对原记录与哈希后清理。部署管理员账号和 `/root` 排除在删除归档处理范围之外。归档与清理仍使用不能绑定到 Agent 的独立 root 维护作用域。未配置归档目录时，认证仍会撤销账号访问，Linux home 等待配置后处理。

### 会话永久删除

`DSH_SESSION_DELETION_ENABLED=true` 用于采用 PostgreSQL 会话持久化和原版内存正文索引的 Web Profile。此装配通过原版公开的投影缓存领域契约接管缓存句柄，保留原版缓存的读取与写入。会话删除时仅移除该会话的检查点，已存在的其他检查点可继续使用。启用了持久化正文索引的 Profile 需要索引提供方先支持按会话清理。

已登录页面通过公开的 `webserver/index-inject` 接收 `DSH_SESSION_DELETION_V1`，其中的 `available` 表示服务当前是否支持永久删除。`GET /session-deletion/v1` 仍可探测这一状态，删除请求始终重新核对身份、权限和目标会话。

同源 `/session-deletion/v1` 由账号会话控制器提供，使用已有登录身份和会话归属。仅接受已归档、无运行活动、无派生会话的目标。执行在中央服务，先持久化删除状态并撤销目标的普通访问，等待会话持有者释放，再通过当前会话持久化提供方的版本化能力清除日志。投影缓存通过同一存储领域的写队列清理目标检查点，并对正在删除或已删除的会话阻止迟到的缓存写入。账号工作区服务清理展示顺序，原版工作区注册表清理归档和置顶标记。收尾失败保留进度，重启后继续。删除结果只对发起账号可见。删除会话会撤销附件访问，保留工作区内的个人文件和附件原件。

[自动化授权](src/schedule/authority.ts) 在请求和后台投递时重新检查 `userAuth` 的 `system.self.access` 与会话归属。

## 存储契约

通过 [`persistence.workspace`](src/contracts/persistence.ts) 使用受限的 KV 单元。保存内容包括会话归属、账号归档、工作区。会话日志沿用宿主 `sessionPersistence` 接口，自动化及投影缓存沿用宿主存储域。

定时投递和队列恢复沿用调度器原有的重试。通过 `monitoring.events` 发送系统主体、后台来源、任务、操作 ID 与尝试次数。仅在同一次投递回执保存成功或待处理消息已恢复时关联成功。无待处理消息、手动触发、任务编辑、删除、进程重启均不推断自动恢复。
