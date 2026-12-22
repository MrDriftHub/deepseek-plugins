# PostgreSQL 持久化

`dsh-plugin-core-postgres` 提供数据库连接、聊天会话、通用 KV、用户管理、知识库业务数据、上下文压缩设置、监控、技能、测评和应用设置的 PostgreSQL 存储。登录鉴权、成员审核、组织管理和权限判定由各自的业务插件执行。当前验证基线为 DSH `0.2.3-alpha.3`。

## 启动配置

默认配置把会话和应用数据写入 PostgreSQL，禁用官方 JSON 与 JSONL 存储。启动前必须设置 `DSH_PERSISTENCE_POSTGRES_URL`。

| 变量 | 值 |
| --- | --- |
| `DSH_PERSISTENCE_POSTGRES_URL` | 启用所需的 `postgresql://` 连接串 |
| `DSH_PERSISTENCE_POSTGRES_SCHEMA` | 缺省为 `dsh` |
| `DSH_PERSISTENCE_POSTGRES_NAMESPACE` | 缺省为当前 DSH profile 名称，如 `web` |
| `DSH_PERSISTENCE_POSTGRES_MAX_CONNECTIONS` | 缺省为 `10` |
| `DSH_PERSISTENCE_POSTGRES_MAX_SESSION_CONNECTIONS` | 缺省为 `32` |
| `DSH_PERSISTENCE_POSTGRES_CONNECTION_TIMEOUT_MS` | 缺省为 `10000` |
| `DSH_PERSISTENCE_POSTGRES_STATEMENT_TIMEOUT_MS` | 缺省为 `30000` |
| `DSH_PERSISTENCE_POSTGRES_IDLE_TIMEOUT_MS` | 缺省为 `30000` |

将本表中的变量写入 `$HOME/docker-data/deepseek-harness/volumes/conf/.env`，变更后重启 Web 服务。参见[站点配置](../../../docker/README.md#站点配置)。

同一个数据库和 Schema 可以承载多个 namespace。每个并发运行的 profile 应配置各自的 namespace。同一 namespace 只允许一个写入实例。需要在数据库权限层限制应用身份时，应为实例配置各自的数据库角色和 Schema 授权。

## 装配入口与业务服务

| 装配入口 | 服务或协议 | 负责的内容 |
| --- | --- | --- |
| [根入口](src/index.ts) | 内部隔离的 `postgresPersistence` | 连接池、Schema、命名空间写入权、故障恢复和事务 |
| [/session](src/session/index.ts) | 宿主 `SessionPersistence` 协议 | 聊天会话头、事件、派生关系、写租约和删除标记 |
| [/storage](src/kv/index.ts) | `storage.backend` 的 `postgres` 后端 | 宿主 KV 协议，供仍使用 `storageDomain` 的插件调用 |
| [/iam](src/database/iam.ts) | `persistence.iam` 第一版 | 账号、组织、角色和授权关系的专用表 |
| [/rag](src/rag/index.js) | [`persistence.rag` 第一版](../dsh-plugin-app-rag/src/contracts/persistence.ts) | 知识库、文档、代次、分块和正文的关系表 |
| [/monitoring](src/monitoring/index.js) | [`persistence.monitoring` 第一版](../dsh-plugin-system-monitoring/src/contracts/persistence.ts) | 监控数据空间、规则、事件、运行采样和词元报表 |
| [/memory](src/memory/index.ts) | [`memory.storage` 与 `memory.storage.state` 第四版](../dsh-plugin-app-memory/src/contracts/persistence.ts) | 上下文压缩设置和本线程历史消息读取 |
| [/skills](src/skills/index.ts) | `persistence.skills` | 技能包、图标、安装回执、发布与使用计数 |
| [/rag-evaluation](src/rag-evaluation/index.js) | `persistence.ragEvaluation` | 题集、测评任务、结果、命中与统计 |
| [/chat](src/settings/chat.ts)、[/database-tool](src/settings/database-tool.ts) | `persistence.chat`、`persistence.databaseTool` | 普通对话策略、数据库工具连接及提示 |
| [/prompt](src/settings/prompt.ts) | `persistence.prompt` | 普通对话和工作区的系统提示词、问题优化配置 |
| [/workspace](src/kv/workspace.ts)、[/models](src/kv/models.ts) | `persistence.workspace`、`persistence.models` | 各自限定的 KV 单元 |

`postgresPersistence.transaction(run)` 在当前命名空间的写入权核验通过后执行回调。回调成功才提交，抛错时回滚。提交时断线会报告 `WRITE_OUTCOME_UNKNOWN`，调用方应停止发布未确认的状态并重新加载。提供方不重放写入。

### 业务插件怎样使用存储

各业务插件通过 Cordis 声明依赖，启动时取得同一作用域内唯一的服务。每个业务包在自己的 `src/contracts/persistence.ts` 定义接口并从 `./persistence` 导出类型。[本包的类型快照](src/contracts)只用于独立构建，由工作区检查脚本核对。服务端只传递业务记录、必要的校验和操作回调。各业务槽位均不向调用方提供 SQL、表名、连接池或事务客户端。登录会话归 `authentication`，聊天会话归 `session`。聊天和 KV 继续实现宿主的公开协议。

- `persistence.rag.open` 用数据空间和路由标记校验当前目录，返回文档、正文、分块和检索接口。已绑定存储的数据禁止回退到空目录。向量、图和 SSH 原件由各自服务提供。
- `persistence.monitoring.open` 按数据空间初始化监控表并取得写入权。`record` 同一事务更新请求统计、命中、异常和词元数据。`saveSettings` 检查修订号和提交前的授权。业务插件负责采集策略、脱敏和权限判定。
- 监控的 `monitoring_receipts` 按数据空间和事件 ID 去重，只保存指纹和统计日期。相同账号、同一原因的异常计一次，各次真实调用仍独立统计。回执随统计保留期限清理。只有模型和浏览器请求计入请求错误与请求耗时。
- `monitoring_failures.fields` 保存异常来源、分类关联信息、等级、恢复状态和追溯 ID。相同原因的影响范围显示总数和至多 20 条调用，历史无关联 ID 的记录独立展示。`recover` 只更新匹配账号与原因的现存异常，重试中、已恢复和重试耗尽分别显示警告、提示和错误，并保留首次等级。异常明细沿用保留期限和每账号数量限制。审计使用 `monitoring_audit` 独立去重和留存，不随异常明细清理。
- 业务只读操作断线后仅在原有重试成功时通过可选的 `monitoring.events` 槽位补报失败与成功两次尝试，共用同一个操作 ID。仅传递时间、耗时和限定的故障码，排除监控自身查询、内部 SQL、连接参数与结果。槽位缺失或异常不影响业务。写入仍只执行一次。
- `memory.storage` 仅提供压缩配置读写（`readSettings`、`saveSettings`）和本线程历史消息读取（`sourcePage`、`readSourceBatch`）。`memory.storage.state` 只公开版本号 4 和就绪状态。业务插件在服务端绑定当前线程并核验权限。存储侧在查询前后核验账号和线程归属，只读取该线程已提交的用户和助手消息，排除继承记录与已清除的线程。
- 连接、凭据和故障恢复由 `database` 统一管理。业务服务无需提供或返回地址、Schema、密码或 TLS 设置。监控关闭时排空写入并释放自身句柄，共享连接池由根服务关闭。
- 更换存储实现时，在对应的 Cordis 作用域停用 `rag-persistence-postgres`、`memory-persistence-postgres` 或 `monitoring-persistence-postgres`，以同名、同版本的业务服务替换。替代实现无需依赖本包。实际数据切换前单独校验目标和现有数据，启动时不自动搬迁。连接参数只在存储提供方配置。
- `postgresPersistence` 仅在本包的 Cordis 隔离作用域中共享。SQL、表结构和数据库驱动归本包。技能商店提供发布校验、安装约束等回调，测评提供统计和错误规则。各自通过 `open` 取得业务方法。
- 自研插件定义自己的持久化契约。`settings/` 适配器在服务端固定 KV 单元，调用方只能访问所获契约。`kv_units` 校验命名空间、单元名和版本。`kv_globals` 保存单元级配置，`kv_records` 保存按账号、作用域或凭据 ID 隔离的记录。
- 模型使用 `dsh_global_models`，普通对话策略使用 `dsh_chat_policy`，提示词使用 `dsh_prompt_ordinary`、`dsh_prompt_workspace`、`dsh_prompt_optimization`，数据库工具使用 `dsh_database_connections` 和 `dsh_database_prompts`。
- 提示词的三个 KV 各自保存配置对象。更新会锁定对应记录，在同一个事务内合并变更字段、重新核验权限。其他字段保持原值。
- 上下文压缩参数使用 `dsh_memory_compaction`。监控使用 `dsh_monitoring_settings` 和 `dsh_monitoring_scope`。知识库使用 `ui_rag`，知识库凭据与账号初始密码分别使用 `dsh_rag_credentials`、`dsh_auth_settings`，由 `DSH_SETTINGS_ENCRYPTION_KEY` 加密并绑定命名空间、单元和 ID。
- 会话、知识库正文与分块、监控事件和统计继续使用业务表。版本化配置文档的 `read()` 返回当前版本或空值。`save(expected,next,authorize)` 首次保存使用 `default`，后续必须携带上一版本。冲突返回 `false`，权限回调抛错会回滚。连接密码由数据库工具加密，提供方只保存密文。
- 新库按当前结构初始化。知识库不自动导入旧 KV 目录、转换正文或回填分块统计，监控不自动升级旧表或推算历史统计。遇到旧结构，先离线核对源数据、备份及目标表，再单独完成切换。
- 维护契约时先修改业务包，在 `plugins` 目录运行 `node scripts/check/storage-boundaries.mjs --sync` 同步类型，再调整适配器并运行 `npm run check`。普通检查与打包只读校验。破坏性改动需协调契约版本和实现。

### 用户管理存储槽位

`persistence.iam` 是受信服务端插件之间的 Cordis 服务。[认证](../dsh-plugin-core-authentication/src/contracts/persistence.ts)、[组织](../dsh-plugin-core-identity/src/contracts/persistence.ts)、[授权](../dsh-plugin-core-access/src/contracts/persistence.ts)分别维护自己的契约，本包[组合实现](src/contracts/iam.ts)。业务插件只声明自身消费的接口，通过 `ctx.get('persistence.iam')` 取得服务。浏览器和模型工具无法通过业务 API 直接调用这些存储方法。部署管理员由环境配置生成，普通账号的凭据只存密码派生值和盐，登录会话只存令牌摘要。

| 接口 | 方法 | 对应表 |
| --- | --- | --- |
| [`authentication`](src/authentication/index.ts) | `load`、`saveUser`、`deleteUser` | `user_accounts`、`user_credentials`、`user_account_deletions` |
| `authentication` | `saveSession`、`removeSessions` | `user_sessions`，与聊天会话表分开 |
| `authentication` | `loadBinding`、`saveBinding`、`loadDevices`、`saveDevice`、`removeDevice` | `user_host_bindings`、`user_devices`、`user_device_sessions` |
| [`identity`](src/identity/index.ts) | `load`、`save` | `user_organizations`、`user_memberships` |
| [`access`](src/access/index.ts) | `load`、`save` | `user_roles`、`user_role_permissions`、`user_organization_roles`、`user_member_grants` |
| `transaction(run)` | 在同一事务内协调组织、成员和角色写入 | `user_revisions` 分别保存目录和授权修订号 |

[建表定义](src/database/iam-schema.ts) 以 `namespace` 隔离不同 Profile。组织和角色按主键增量写入，保留顺序、可授予权限和授权来源。组织与授权写入要求当前修订号与旧快照一致，成功后修订号加一。冲突返回 `409`。

审核成员时，认证插件持有账号写入队列，通过 `authentication.saveUser(user, { revokeSessions, stage })` 保存账号和凭据，按请求撤销旧登录。提供方在同一事务内调用 `stage(transaction)`。组织和权限插件分别执行 `identity.save(transaction, previous, next)` 与 `access.save(transaction, previous, next)`。任何一步失败均回滚，提交成功才替换内存快照并发送变更通知。注销先停用账号、撤销登录并解除关联，资源收尾后再删除凭据并保存注销记录。

### 替换存储实现

1. 实现 `IamPersistenceV1`，注册 `ctx.provide('persistence.iam', service)` 并声明 `version: 1`。账号、组织和授权共用事务，提供方需同时实现三组接口。事务凭据仅在回调期间有效，禁止跨实例使用。
2. 在 Cordis 装配中停用 `iam-persistence-postgres`，启用替代实现。同一作用域只注册一个提供方。其他入口可以继续使用。缺少服务时用户管理等待依赖，禁止悄悄切换到空存储。
3. 空库由提供方初始化。已有环境须在切换前离线复制并比对账号、凭据、登录状态、目录、授权来源和修订号。启动过程不导入旧 KV，也不双写。切换后有新写入时，回切前需先对齐数据。


## 会话永久删除的存储边界

`/session` 在已挂载的会话持久化服务上提供 Host 接口 `centralSessionPurge`。接口第一版接受会话 ID 和可选的取消信号。调用方须先校验登录和会话归属、持久阻止目标重新打开并收尾会话运行。此接口只接收已经完成上述步骤的宿主调用。

PostgreSQL 提供方管理本 namespace 的会话日志与删除标记，并使用会话写租约在一个事务中写入标记、删除会话头与事件。打开的句柄或仍存在的派生会话会使该次删除失败。派生记录的首次落盘与父会话删除互斥。成功后相同 ID 无法重新创建，重复删除可以安全确认结果。

工作区归档与排序、账号归属、投影缓存和附件由各自的服务协调。此接口的删除范围仅覆盖本提供方的会话头和会话事件。

## 开发验证

`plugins/dev.ps1 -Action build -Plugin dsh-plugin-core-postgres` 构建插件。在插件目录运行 `npm test`。设置 `IAM_TEST_PG` 为回环地址下的一次性 `plugin_qa` 数据库连接串后，测试会覆盖跨域回滚、命名空间隔离、批量成员写入和重连恢复。
