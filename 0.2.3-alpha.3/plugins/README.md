# Web 插件开发

从本版本目录进入 `plugins/` 即可使用同一份 pnpm 工作区。中央 Web 在 3080 提供浏览器界面和共享服务，每个账号的工作区文件与命令由其 SSH 执行环境处理。[部署步骤](../README.md)

## 按功能定位插件

各插件的目录职责、调整理由、验证结果和未覆盖范围见[插件目录审查](DIRECTORY-REVIEW.md)。监控中心的采集边界、逐包接入、验收和回退见[统一采集交付记录](MONITORING-DELIVERY.md)。

目录名和 `package.json.name` 统一使用 `dsh-plugin-类别-功能`。类别分为核心服务 `core`、业务应用 `app`、智能体工具 `tool`、系统管理 `system`、主题 `theme` 和兼容适配 `compat`。Cordis 条目、服务、工具和数据标识独立命名。

| 插件源码和使用说明 | 负责的能力 | 自行登记的权限范围 |
|---|---|---|
| [dsh-plugin-core-authentication](packages/dsh-plugin-core-authentication/README.md) | 个人中心、注册审核、登录、凭据、会话撤销及外部身份提供方 | 账号管理 |
| [dsh-plugin-core-gateway](packages/dsh-plugin-core-gateway/README.md) | HTTP 和 WebSocket 准入、原生远程访问策略与资源归属校验 | 校验账号与资源归属 |
| [dsh-plugin-core-identity](packages/dsh-plugin-core-identity/README.md) | 组织树和成员关系 | 组织 |
| [dsh-plugin-core-access](packages/dsh-plugin-core-access/README.md) | 提供管理接口与权限状态，校验组织范围、组织授权和权限委托 | 角色和授权 |
| [dsh-plugin-core-user](packages/dsh-plugin-core-user/README.md) | 用户管理界面，通过 Cordis 服务读取状态和提交动作 | 按账号、目录和权限服务登记的权限显示 |
| [dsh-plugin-core-workspace](packages/dsh-plugin-core-workspace/README.md) | 账号工作区、会话、审批、附件授权及任务调度 | 按账号和资源归属隔离 |
| [dsh-plugin-core-workspace-ssh](packages/dsh-plugin-core-workspace-ssh/README.md) | SSH 身份、文件读写、终端、沙箱与隔离的 Workflow 运行时 | 部署环境变量 |
| [dsh-plugin-core-models](packages/dsh-plugin-core-models/README.md) | 全站模型配置及凭据管理、侧栏模型列表和创建、编辑表单 | 管理模型 |
| [dsh-plugin-core-postgres](packages/dsh-plugin-core-postgres/README.md) | 业务存储契约的 PostgreSQL 实现、宿主会话与 KV 后端 | 无独立页面或用户操作 |
| [dsh-plugin-app-chat](packages/dsh-plugin-app-chat/README.md) | 从侧栏品牌区或「新建对话」进入普通会话，按「聊天」分组，沿用原生会话与预览，按账号、日期和会话隔离文件。通过 `chat.prompt` 槽位接收普通对话的系统提示词。可按插件包名屏蔽提示、上下文、工具和技能，见[索引采集](packages/dsh-plugin-app-chat/scripts/capability-index/README.md) | 登录后可用 |
| [dsh-plugin-app-skills](packages/dsh-plugin-app-skills/README.md) | 技能目录、发布、账户内安装与加载 | 技能、技能商店、技能管理 |
| [dsh-plugin-app-rag](packages/dsh-plugin-app-rag/README.md) | 公共和私有知识库、文档导入、带原文引用的混合检索 | 知识库 |
| [dsh-plugin-app-rag-evaluation](packages/dsh-plugin-app-rag-evaluation/README.md) | 综合大屏、个人题集、批量生成、跨库测评、逐题对照与运行监测 | 知识库测评及其页签 |
| [dsh-plugin-app-memory](packages/dsh-plugin-app-memory/README.md) | 按模型压缩、手动 `/compact`、工具结果裁剪、图片超限处理及本线程历史消息搜索 | 记忆管理 → 上下文压缩 |
| [dsh-plugin-app-session-archive](packages/dsh-plugin-app-session-archive/README.md) | 归档和恢复个人会话，使用已安装后端支持的永久删除能力 | 数据管理、未归档、已归档 |
| [dsh-plugin-app-prompt](packages/dsh-plugin-app-prompt/README.md) | 管理普通对话和工作区的系统提示词，提供输入框建议、问题优化 | 提示词、系统提示词、问题优化 |
| [dsh-plugin-tool-database](packages/dsh-plugin-tool-database/README.md) | PostgreSQL 连接、对象浏览、查询和图表 | 数据库查询页 |
| [dsh-plugin-tool-chart](packages/dsh-plugin-tool-chart/README.md) | 在中央 Host 渲染 PNG/SVG，将文件写入当前会话的工作区 | 对话工具 |
| [dsh-plugin-system-monitoring](packages/dsh-plugin-system-monitoring/README.md) | 全站请求、用量、性能与异常监测，安全审计和聊天轨迹 | 监控中心及其 11 个二级页签 |
| [dsh-plugin-theme-yujun](packages/dsh-plugin-theme-yujun/README.md) | YuJun 主题，提供登录页、侧栏和对话首页外观及工作台明暗配色 | 仅提供外观 |
| [dsh-plugin-compat-harness](packages/dsh-plugin-compat-harness/README.md) | 浏览器运行兼容、样式回退、Web 桌面能力探测与 HTML 工作区图片预览 | 沿用宿主和工作区授权 |

## 数据放在哪里

| 数据 | 保存位置 |
| --- | --- |
| 会话历史、账号、组织、角色、审计事件、工作区归属、模型配置与附件引用 | PostgreSQL 的会话和应用状态表，默认使用 `dsh` schema |
| 项目会话上传的文件和图片 | SSH 工作区的 `.session/YYYY-MM-DD HH:mm:ss/<会话摘要>/` |
| 普通聊天上传的文件和图片 | SSH 账号主目录的 `.tmp/YYYY-MM-DD/session-<UUID>/`，按会话创建日定位 |
| 知识库原件 | SSH 上的公共目录 `/home/.rag` 或个人目录 `~/.rag`。分块、索引和测评数据由业务插件管理 |

## 账号与授权

网关验证 HTTP 和 WebSocket 的来源及当前会话。部署管理员维护账号、目录和业务角色。普通账号通过直接所属组织获得角色权限。管理权限的范围覆盖被授权组织及其下级。下级组织的成员只获得其直接所属组织选择的角色。

### 用户管理的源码入口

| 修改内容 | 维护插件 | 主要文件 |
| --- | --- | --- |
| 登录、注册、账号与平台身份 | [core-authentication](packages/dsh-plugin-core-authentication/README.md) | [登录页](packages/dsh-plugin-core-authentication/src/client/standalone/pages/login/LoginPage.js) · [注册页](packages/dsh-plugin-core-authentication/src/client/standalone/pages/register/RegisterPage.js) · [服务端路由](packages/dsh-plugin-core-authentication/src/server/routes) |
| 组织树与直属成员 | [core-identity](packages/dsh-plugin-core-identity/README.md) | [组织操作](packages/dsh-plugin-core-identity/src/server/services/organizations.js) · [成员关系](packages/dsh-plugin-core-identity/src/server/services/memberships.js) |
| 权限目录、角色和组织授权 | [core-access](packages/dsh-plugin-core-access/README.md) | [范围判定](packages/dsh-plugin-core-access/src/server/policies/scope.js) · [管理请求](packages/dsh-plugin-core-access/src/server/management/transaction.js) · [客户端状态](packages/dsh-plugin-core-access/src/client/state/permissions.ts) |
| 用户管理存储 | [core-postgres](packages/dsh-plugin-core-postgres/README.md) | [认证契约](packages/dsh-plugin-core-authentication/src/contracts/persistence.ts) · [组织契约](packages/dsh-plugin-core-identity/src/contracts/persistence.ts) · [授权契约](packages/dsh-plugin-core-access/src/contracts/persistence.ts) · [共同事务](packages/dsh-plugin-core-postgres/src/database/iam.ts) |
| 用户管理三个页签与弹窗 | [core-user](packages/dsh-plugin-core-user/README.md) | [成员](packages/dsh-plugin-core-user/src/client/pages/members) · [组织](packages/dsh-plugin-core-user/src/client/pages/organizations) · [角色与权限](packages/dsh-plugin-core-user/src/client/pages/roles) |

插件入口负责装配。`src/contracts` 放插件自己的契约与校验规则，`src/client` 按页面、组件、状态和槽位划分，`src/server` 按路由、业务服务、策略与存储划分。插件按实际职责建立目录，跨插件只使用 Cordis 服务、事件和 UI 槽位。

1. 认证提供 `userAuth` 与当前连接的 `authorizationState`。目录独立管理组织和成员关系。
2. 授权先开放 `access.permissions` 供各插件登记权限。账号、存储与目录服务就绪后再挂载授权判定和管理服务。停用依赖时释放对应服务，依赖恢复后重新装配。
3. 用户管理订阅 `access.state`，按可见页签通过 `access.management` 请求数据。服务端复核会话、授权范围和版本，把账号及目录写入交给各自的维护插件。
4. 提交完成后，授权服务根据变更重新计算当前账号的权限和范围。界面分别处理权限变化与列表变化。关闭管理界面不影响授权判定或后台服务。

业务插件通过 [权限注册接口](packages/dsh-plugin-core-access/README.md) 声明一级入口和二级页签，在客户端按权限展示，在服务端逐次校验。后台任务、监控和采集不依赖页面是否可见。权限目录由运行中的插件生成，新增业务插件无需修改授权插件。权限缺失时关闭受保护的入口和操作。

| 能力 | 公开服务 |
| --- | --- |
| 认证、会话及账号状态 | `userAuth`、`authentication.accounts`、`authorizationState`、`platform.accountLifecycle` |
| 外部凭据校验及本地账号绑定 | `authentication.providers` |
| 角色、组织授权及管理请求 | `access.roles`、`access.assignments`、`access.management` |
| 组织读写、同步及成员查询 | `identity.directory`、`identity.memberships` |
| 权限声明、服务端判定和当前页面授权 | `access.permissions`、`access.authorize`、`access.state` |
| 监控中心统一事件写入 | `monitoring.events` 只写服务，`monitoring.audit` 是独立的页面权限键 |

## 存储契约与实现

业务插件定义自己需要的操作、数据形状和版本，声明 Cordis 依赖，再从当前作用域获取服务。存储插件注册实现并管理连接、表、写入权、事务和故障恢复。比如技能商店声明 `persistence.skills`，用 `open(bindings)` 传入校验规则，调用返回的 `publish` 等方法。PostgreSQL 实现用 `ctx.provide` 绑定服务。两边可以独立构建。

| 契约维护方 | 业务插件获取的服务 | 数据及约束 |
| --- | --- | --- |
| [core-authentication](packages/dsh-plugin-core-authentication/src/contracts/persistence.ts) | `persistence.iam.authentication` | 账号、密码凭据、登录会话、设备与绑定 |
| [core-identity](packages/dsh-plugin-core-identity/src/contracts/persistence.ts) | `persistence.iam.identity` | 组织树、直属成员 |
| [core-access](packages/dsh-plugin-core-access/src/contracts/persistence.ts) | `persistence.iam.access` | 角色、权限与授权来源 |
| [core-workspace](packages/dsh-plugin-core-workspace/src/contracts/persistence.ts) | `persistence.workspace` | 会话归属、工作区和归档。聊天日志遵循宿主 `sessionPersistence` |
| [core-models](packages/dsh-plugin-core-models/src/contracts/persistence.ts) | `persistence.models` | 全局模型设置 |
| [app-chat](packages/dsh-plugin-app-chat/src/contracts/persistence.ts) | `persistence.chat` | 普通对话策略与首页打开行为 |
| [app-prompt](packages/dsh-plugin-app-prompt/src/contracts/persistence.ts) | `persistence.prompt` | 普通对话、工作区及问题优化的独立配置 |
| [app-memory](packages/dsh-plugin-app-memory/src/contracts/persistence.ts) | `memory.storage`、`memory.storage.state` | 压缩设置及本线程历史消息读取 |
| [app-skills](packages/dsh-plugin-app-skills/src/contracts/persistence.ts) | `persistence.skills` | 技能包、图标、安装回执和计数 |
| [app-rag](packages/dsh-plugin-app-rag/src/contracts/persistence.ts) | `persistence.rag` | 知识库配置、加密凭据、文档、分块和索引代次 |
| [app-rag-evaluation](packages/dsh-plugin-app-rag-evaluation/src/contracts/persistence.ts) | `persistence.ragEvaluation` | 题集、测评任务、结果、命中和汇总 |
| [system-monitoring](packages/dsh-plugin-system-monitoring/src/contracts/persistence.ts) | `persistence.monitoring` | 规则、事件、请求与词元统计、独立审计表和会话轨迹只读查询 |
| [tool-database](packages/dsh-plugin-tool-database/src/contracts/persistence.ts) | `persistence.databaseTool` | 连接配置、密码密文、模型提示词 |

- 用户管理三方获取同一个 `persistence.iam`，表中后缀表示各自的接口。一次审核共用不透明事务凭据，提交后才发布状态。用户管理界面只订阅状态并请求管理操作。
- [装配文件](packages/dsh-plugin-core-postgres/cordis.patch.yml)将数据库服务隔离到提供方内部。换实现时，在同一作用域停用对应入口，再注册同名同版本服务。用户管理三个接口一起切换。工作区归属与会话持久化须使用匹配的后端。
- 自动化、投影和测评监控事件按各自的宿主存储域契约使用统一 KV。知识库设置通过 `rag.settings` 工厂和 `rag.settings.state` 发布给测评界面，权限校验和配置读写归知识库插件。SSH 文件、向量索引及外部数据库查询目标独立管理。
- 新增契约时在业务包提供 `./persistence` 的纯类型导出，并登记到[检查脚本](scripts/check/storage-boundaries.mjs)。在 `plugins` 运行 `node scripts/check/storage-boundaries.mjs --sync` 显式同步实现方类型快照，随后核对实现。`npm run check:storage` 核验快照和存储边界。`check` 和 `pack` 同样执行检查。
- 切换已有部署时，须单独核对配置及密钥。旧文件不在启动时自动导入，原件不清理。参见[提供方说明](packages/dsh-plugin-core-postgres/README.md)。

## 配置和业务数据存在哪里

| 内容 | 保存位置 |
| --- | --- |
| 模型、普通对话、提示词、知识库、监控、记忆和数据库工具的可编辑配置 | PostgreSQL 的 `kv_globals` 和 `kv_records`。`kv_units` 记录命名空间和单元版本。业务插件使用对应契约，由存储提供方固定单元。 |
| 账号、凭据、登录会话、设备、组织、成员、角色和授权 | `user_` 开头的 14 张表。账号登录会话在 `user_sessions`，对话会话在 `sessions`。 |
| 监控事件、异常、服务采样、统计和安全审计 | `monitoring_` 开头的 9 张表，含事件回执 `monitoring_receipts` 和审计表 `monitoring_audit`。`monitoring_meta` 以 `scope` 为主键。开关、保留期、关键词分组和替换规则在 `dsh_monitoring_settings` 中按作用域和所有者隔离。 |
| 会话事件、知识库正文与分块、测评和技能 | 对应业务表。账户附件和知识库原件由 `platform.accountFiles` 保存在 SSH 服务器。 |
| 部署账号、数据库与 SSH 连接参数、三项加密密钥 | `conf/.env`，参见[配置模板](../docker/dsh/.env.example)。SSH 私钥和 TLS 证书放在同一目录。 |
| 宿主与插件运行文件 | Web 启用清单在 `package.json`，插件和运行依赖在 `node_modules/`。站点覆盖项保存在 `conf/cordis.patch.yml`，与插件分开维护。 |

## 账号、工作区与 SSH 如何协作

| 业务需要 | 通过 Cordis 获取 | 缺少能力时 |
| --- | --- | --- |
| 确认登录身份及平台能力 | `userAuth`，由账号认证插件提供 | 拒绝请求 |
| 核对工作区、主会话与子会话的归属 | `platform.workspaceOwnership`、`platform.sessionOwnership`，由账号工作区提供 | 不返回未核验的资源 |
| 访问账号文件 | `platform.accountFiles`，由工作区 SSH 提供 | 停用相关操作 |
| 启动命令、终端或沙箱 | 工作区通过 `platform.workspaceExecution` 绑定账号，工具使用 `userExecution` | 保留已有归属和历史读取，禁止在 Web 主机执行用户命令 |

服务端用当前身份核验业务权限，再把账号 ID 传给文件服务。`withFiles` 回调结束后文件句柄失效。共享原件还需由业务插件核验资源权限。

新插件通过 `ctx.inject` 等待服务就绪，或在请求时用 `ctx.get` 检查可选能力。服务撤销时同时撤销授权。插件只声明自己需要的接口，禁止跨包导入实现和直接引用 Harness 源码。

## 选择接口

先确定数据属于平台、账号还是会话，再选择操作接口。平台模型凭据和插件清单由中央服务持有。个人会话、工作区文件与附件分别通过对应的授权服务读写。服务端复核账号与目标资源归属。仅在交互层消费数据时，优先使用官方页面槽位和已有服务。

例如，HTML 图片补丁在 `sidebar.right.tab.document` 注册 HTML 渲染器，从当前文件地址提取会话及报告路径，将其作为 `workspaceFiles.readBytes` 的 `sessionId` 与 `baseFile` 读取相对路径。在同目录创建页面与图片即可测试。切换账号后用各自会话验证隔离。[补丁源码](packages/dsh-plugin-compat-harness/src/client/workspace-reader.ts)

## 主题槽位规范

- **页面所属插件**负责布局、操作、权限和默认显示。在实际渲染位置声明有独立用途的槽位，在插件说明中列出名称、类型、参数、声明时机和空缺行为。没有合适的公开槽位时，先完善所属插件的接口。主题不得改写其他插件的 DOM、私有样式或翻译。
- **主题插件**通过 `theme.overrideTokens` 提供基础配色。每个可选的客户端槽位单独使用 `ctx.slots.inject` 等待声明，在回调中返回 `ctx.slots.register` 的清理函数。缺少一个槽位时，其他槽位照常注册。槽位撤销时释放本项，重新声明后再次接入。避免把业务插件列为主题的必需服务。
- **默认显示**由页面确定。图标和名称可各自使用默认值或留空。背景装饰原样传递 `children`，没有装饰时仍能操作原页面。自研页面的默认外观保持品牌中立。宿主自带的回退内容遵循宿主协议。登录页通过独立事件收集静态外观数据，每项单独校验，未配置的项目不提交。
- **验收**至少覆盖未装主题、未装可选业务插件、只声明一个相关槽位、延后声明、撤销再声明和完整加载。核对无重复注册、其他外观不变、页面功能可用。登录外观另测缺项、无效数据和重复贡献。客户端同优先级的单占槽位冲突应修正插件配置，不能当成缺失处理。

参考 [YuJun 主题](packages/dsh-plugin-theme-yujun/README.md)、[普通对话首页](packages/dsh-plugin-app-chat/README.md) 和 [账号外观协议](packages/dsh-plugin-core-authentication/README.md)。

## 复用 Web 组件

先查本版本已安装的 `@deepseek-ai/dsh-client-ui-primitives` 的公开导出和类型，再确认 Web 宿主能加载该模块。通过包名导入组件、图标和提示，使用官方主题变量。不要从 Harness 源码、别的自研插件或项目级共享目录引入实现。只有宿主缺少相应能力时才在所属插件内补充。

页面操作结果使用官方 `Toast`。每次显示递增 `key`，通过 `onDone` 清理状态。成功传 `tone="success"`，其他状态传对应的官方图标。测试同一消息连续触发、消失时机和操作按钮。原生 `dialog.showModal()` 会盖住挂在 `body` 的提示，校验失败时应在弹窗内显示原因并保留表单。独立登录页在宿主启动前用本页的无障碍状态区域反馈。

### DSH 界面标准

- 插件设置的二级导航统一在左侧连续排列，仅显示文字，不加图标、圆点、分组或分隔空行。每行高 32px，间距 2px，文字左侧留 12px，字号 14px，行高 22px。选中项使用主题强调色和 600 字重，底色与悬停一致。窄屏改用选择框。
- 目录树对齐宿主侧栏。行高 32px，行距 2px。图标从行左侧 12px 处开始，距悬停底色左边缘 9px。图标宽 16px，图文间距 6px，展开箭头与图标共用位置。
- 树行末操作按钮占 28 × 28px。悬停时只突出按钮，保留已有选中态。沿用工作区按钮的 `Tooltip`，悬停 500ms 或键盘聚焦时在下方居中显示深色提示，移出或展开菜单时收起。左侧树菜单从按钮下方向右展开，表格末列菜单向左展开。靠近窗口边缘时允许翻转。
- 按钮和菜单项只写动作，提示及可访问名称补全对象。相同动作只留一个入口。紧凑操作菜单按内容定宽，短文案可用 84px 最小宽度，长文案随内容伸展并受视口约束。选择字段和分页菜单按触发控件对齐。
- 数据表格以知识库文档列表为准。所有表格的表头、分组行和数据行两端统一使用主题小圆角（缺省 8px）。跨列单元格四角一致，悬停、选中和键盘聚焦时保留圆角。字号 13px，单元格上下留 9px、左右留 10px。表头固定，在页面底色上叠加主题悬停色。操作独立成列并右对齐。分页默认每页 20 条，可切换到 50、100 条。

## 脚本放在哪里

使用 `tsc` 编译到 `lib/` 的插件可在构建前调用 [clean-lib.mjs](scripts/build/clean-lib.mjs)，避免打包已移除的服务入口。

| 目录 | 职责 |
| --- | --- |
| [scripts/build/](scripts/build/) | 编译 Web 客户端，使用当前 pnpm 执行工作区命令 |
| [scripts/check/](scripts/check/) | 校验版本和归档，检查插件间依赖及包内文件 |
| `packages/<插件目录>/scripts/` | 仅服务所属插件，如数据库提供方选择 |

旧开发数据迁移按[项目约定](../../AGENTS.md#开发阶段的数据处理)临时处理。

## 构建、测试和打包

统一在 `plugins/` 执行 `pnpm install --frozen-lockfile`。开发依赖由工作区根目录的 `node_modules/` 提供，各插件在自身 `package.json` 声明完整依赖并独立打包。不要在 `packages/<插件>/` 单独安装依赖。测试缓存放到 `plugins/.cache/`。

在本版本目录 `0.2.3-alpha.3/` 中运行下列命令。使用 Node.js 24.22.3（24.x）或 26.13.1 及以上，以及 pnpm 11.28.5，`--filter` 的参数取自目标包的 `package.json.name`。

```bash
pnpm --dir plugins install --frozen-lockfile
pnpm --dir plugins run check:versions
pnpm --dir plugins --filter dsh-plugin-compat-harness run check
pnpm --dir plugins --filter dsh-plugin-compat-harness run pack
pnpm --dir plugins run check:packages --built dsh-plugin-compat-harness
```

检查刚构建的包时传 `--built`，只读取 `plugins/.cache/packages/`。省略该选项会先查 `docker/plugins/`，找不到同名交付包时再查缓存。检查命令接收插件目录名，省略目录名可检查全部包。

替换其他包时按其清单运行已有的构建和类型检查脚本，有本地测试文件时运行对应测试脚本。`version`、`package.json.version` 和归档内版本须一致。

## 验收和交付

1. 用干净的官方 Web Profile 安装候选归档，核对插件名、版本、激活状态和公开接口。在正常入口验证主要操作。涉及个人数据时用不同账号分别验证，最后重启并重新读取。
2. 将验收通过的包放入版本目录的 [`docker/plugins/`](../docker/plugins/)。每个包名保留一份当前归档。核对 [`docker/dsh/plugin`](../docker/dsh/plugin) 中的插件选择和顺序。按 [Dockerfile 中的 `volumes` 命令](../docker/dsh/Dockerfile)在构建机使用官方 CLI 安装，导出目标平台的 `package.json` 和完整 `node_modules/`。在隔离环境验证这对文件能断网启动。
3. 协调中央 3080 的[停机更新与回退](../../AGENTS.md#插件更新与本机-3080-部署)，保留现有 `conf/`。在 Safari 从实际工作区验证本次改动。补丁类功能还要单独停用再启用，观察官方行为和补丁行为。修改[宿主构建期补丁](packages/dsh-plugin-compat-harness/README.md#构建期子智能体补丁)时须额外验证并更换 Web 镜像。
