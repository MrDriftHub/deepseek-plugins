# 0.2.3-alpha.3 插件目录审查

本文记录目录调整时的验证结果。下表列出 [packages](packages/) 下的 21 个插件，其中 6 个调整了目录，15 个保留原有结构。当前版本以各包的 `version` 为准。下表省略包名前缀 `dsh-plugin-` 和版本前缀 `0.2.3-alpha.3-`。点插件名可查看各自的说明。

## 怎么判断是否需要调整

沿包的 `exports`、Cordis 组合、服务和槽位入口追到模块使用方，再核对构建脚本、生成文件和测试中的直接引用。优先拆开由不同调用方使用、依赖不同或生命周期不同的代码。只在一个功能内部使用的模块留在一起。文件较长、其他插件有同名目录，都不单独构成移动的理由。

所有插件的构建和 `check` 均通过。表中数字是另外执行的测试结果，跨插件套件与单包套件有交叉，不合计。涉及写入的验证使用隔离数据。

## 已调整

| 插件和新版本 | 目录选择及保留的边界 | 已验证 | 未覆盖 |
| --- | --- | --- | --- |
| [tool-database](packages/dsh-plugin-tool-database/README.md) 0.8.49 | HTTP 管理请求和智能体工具共用查询与配置。按调用关系拆为 `server/http`、`tools`、`query`、`settings`。客户端将连接操作、目录、图表、面板、复用控件和样式分开。权限常量和提示词规则放在插件内部的 `shared`。保留 Host 根入口、四个工具标识和八个辅助产物的加载路径。 | 3 项通过，覆盖当前连接身份、操作权限、写入限制、页面撤权和提示词。核对构建产物，在隔离 Web 验证连接可读且管理提示词受限。 | 未针对真实业务库执行 SQL，未逐张验证图表。 |
| [app-memory](packages/dsh-plugin-app-memory/README.md) 0.3.10 | 记忆中心和设置面板使用同一批接口，分别归入 `client/center`、`settings`。请求集中到 `client/api.ts`。侧栏图标和通用控件独立于设置页。保留压缩、长期记忆、服务端与策略计算边界。 | 主套件 185 项、引擎 8 项通过，含接口、归属、加载和压缩。隔离 Web 验证中心及配置读写。 | 未用线上模型执行长对话压缩和召回。 |
| [app-chat](packages/dsh-plugin-app-chat/README.md) 0.2.21 | 入口保留授权、槽位和订阅生命周期。`client/navigation` 组合侧栏动作、快捷键与页面，`sessions.ts` 处理列表与空会话复用。服务端分离 `session` 的目录和执行，`policy` 的策略编译、绑定和技能过滤。原入口继续导出 `policy`，保留 `chat.prompt` 和 `platform.ordinaryChat`。 | 主套件 32 项、账号和命令补测 19 项通过。覆盖空会话复用、并发、来源、策略、提示词、命令授权和撤权。 | 未向真实模型发送消息，未等待真实跨日切换。 |
| [core-gateway](packages/dsh-plugin-core-gateway/README.md) 0.0.5 | 账号交互、资源读取和 HTTP 响应放入 `connection`。授权动作由 `access` 定义，连接处理器和角色策略共用，减少策略层对传输实现的依赖。根入口和公开的 `native-*` 子路径保持不变。 | 9 项通过，覆盖跨账号隔离、资源归属、登录失效和轨迹授权。另与 Workspace、认证一起通过 4 项审批与归属测试。 | 未做真实外部代理、多实例断线及并发压力测试。 |
| [core-workspace-ssh](packages/dsh-plugin-core-workspace-ssh/README.md) 0.1.7 | 账号与主目录准备、锁及归档归入 `account`，文件授权和完整性验证归入 `files`，远端命令生成归入 `commands`。`scope` 继续控制授权与释放，保留 `native` 的 SSH、终端及隔离执行入口。 | 18 项通过，含 Linux 文件边界。临时 Debian 的两个成员和管理员通过 1 项 SSH/SFTP 集成测试。另用已交付包在断网 Web 容器运行 PTC 和 Workflow，6 项通过，含临时目录隔离和外部写入拒绝。 | 未连接现有业务 SSH 主机，未在生产环境运行终端或工作流。 |

六个新包的 `exports`、宿主及引擎声明、运行时依赖、Cordis 组合文件已与各自旧包核对。公开加载路径都保留，未发现需要再提供旧目录别名的外部使用方。已更新直接引用私有路径的构建脚本、测试和说明。存储边界检查只更新 Database 执行模块的准确路径，未扩大允许访问存储的范围。

## 保留现状

| 插件 | 保留理由 | 已验证 | 未覆盖 |
| --- | --- | --- | --- |
| [core-workspace](packages/dsh-plugin-core-workspace/README.md) | 已按会话、工作区、账号、附件、审批、调度和执行划分。各控制器提供独立入口，远端执行委托给 SSH 服务。 | 16 项通过，另有跨插件归属与审批测试。 | 未跑长周期调度。 |
| [app-skills](packages/dsh-plugin-app-skills/README.md) | 服务端分离授权、HTTP、安装包、仓储和工作区写入。客户端把页面、对话框和请求分开，文件操作只经账号文件服务。 | 16 项通过，另验技能商店、上传对话框与个人列表。 | 未向既有 SSH 工作区安装技能。 |
| [app-rag](packages/dsh-plugin-app-rag/README.md) | 导入队列、文档、预览、检索、向量、存储和传输层各有使用方。检索与设置已通过公开服务和槽位协作。 | 174 项通过，含临时 PostgreSQL 和向量扩展。浏览器检查七项设置。 | 未在实际知识库重建索引，未测外部向量服务容量。 |
| [app-rag-evaluation](packages/dsh-plugin-app-rag-evaluation/README.md) | 前端按测评功能分区，服务端按生成、评估、监测、报告和存储分区。通过 `rag.retrieval`、`rag.settings` 及其状态与 RAG 协作。 | 47 项通过，含统计、仓储、隔离与撤权。 | 未用真实模型批量生成测评数据。 |
| [app-prompt](packages/dsh-plugin-app-prompt/README.md) | 系统提示词和问题优化各管自己的策略。编辑页、输入框增强和服务端槽位承担不同生命周期。 | 8 项通过，另验系统提示词、优化参数和编辑交互。 | 未评估真实模型改写质量。 |
| [app-session-archive](packages/dsh-plugin-app-session-archive/README.md) | 根入口只登记权限。客户端只有一个功能页，API、模型和删除确认已拆开。 | 包内测试命令发现 0 项。另用临时测试检查权限注册、启停和卸载后拒绝操作，双账号验证页面显隐。 | 未执行永久删除及真实会话恢复。 |
| [core-access](packages/dsh-plugin-core-access/README.md) | 权限注册、管理事务、权限计算与客户端状态分别服务于不同调用方。 | 14 项通过，另验双账号实时授权和撤销。 | 未做多实例授权同步压测。 |
| [core-authentication](packages/dsh-plugin-core-authentication/README.md) | 登录页、会话服务、账号仓储及外观槽位边界清晰。保留既有个人中心实现和工作区改动。 | 20 项通过，隔离 Web 完成登录和成员注册。 | 未验证外部单点登录。 |
| [core-identity](packages/dsh-plugin-core-identity/README.md) | 组织命令、校验和目录仓储已拆开，成员关系通过服务提供。 | 5 项通过，含直接成员、层级与循环拒绝。 | 未测试大规模组织树。 |
| [core-models](packages/dsh-plugin-core-models/README.md) | 模型表单、目录、页面状态和服务端配置各有边界，其他功能只需公开的表单与控制器入口。 | 包内 1 项、目录补测 1 项通过。另有表格样式断言失败，详见下文。 | 模型服务使用测试响应，未连真实供应商。 |
| [core-postgres](packages/dsh-plugin-core-postgres/README.md) | 按业务域提供独立仓储入口，通用 KV、事务与契约在基础层维护。避免把各域访问合并到一个入口。 | 现有两个测试文件共 8 项通过。工作区另检查 13 份存储契约和 14 个独立提供方入口。 | `test:host` 指向不存在的 `tests/host.test.mjs`，使用实际的 `test` 套件。未测线上数据库故障切换。 |
| [core-user](packages/dsh-plugin-core-user/README.md) | 成员、组织、角色页面已分开，管理请求由 hooks 协调并复用 `access.management`。 | 4 项通过，另验组织与角色的授权视图。 | 未测超大成员列表。 |
| [system-monitoring](packages/dsh-plugin-system-monitoring/README.md) | 采集、存储、报表、HTTP 和授权已分开。客户端传输与设置独立，公共检查规则仍归本插件。 | 161 项通过，含 PostgreSQL 测试及隔离 Web 读取。 | 未等待真实保留期到期，未做生产采集压测。 |
| [theme-yujun](packages/dsh-plugin-theme-yujun/README.md) | 色板、品牌组件和入口只通过外观槽位提供内容，无需引入业务目录。 | 外观与认证槽位联合测试 79 项通过。 | 未逐浏览器逐主题做像素比对。 |
| [compat-harness](packages/dsh-plugin-compat-harness/README.md) | 浏览器启动、样式兼容、HTML 资源和能力探测各有独立接入点。移动会增加公开子路径与加载顺序的维护成本。 | 7 项通过，含 Chromium 92 启动与路由。 | 未验证 Safari 和其他浏览器版本。 |
| [tool-chart](packages/dsh-plugin-tool-chart/README.md) | 数据、图形定义、图表构造、渲染和文件发布已分开。构造器共用坐标和选项规则，按图形名称拆目录会引入额外依赖。 | 2 项通过，覆盖会话文件范围和只读限制。 | 未对全部图形做渲染对照。 |

## 复核结果与限制

- **构建和装包**　逐包执行构建，工作区 `pnpm run check` 通过。6 个更新包按各自的 `pack` 脚本生成，逐包校验运行时导入、公开入口、资源和依赖。扫描工作区相对导入及本版本目录下的旧路径，未发现遗留引用。
- **隔离验证**　分别用候选包和最终交付目录执行 `node tests/iam/profile-qa/verify.mjs --tgz --full-web`，候选包额外传入 `--candidates`。两次都基于全新的官方 Web Profile、临时 PostgreSQL 和 Chromium 92，两账号授权检查均得到 403 → 200 → 403。RAG 首轮缺少夹具要求的 `vectors_qa`，仅在临时数据库初始化该 schema 后重跑通过。
- **撤权补测**　用临时测试分别打开数据库查询、记忆管理、轨迹跟踪和数据管理。普通成员无授权时没有这四个入口，授权后能打开。普通对话状态、数据库连接列表和记忆中心由 403 变为 200，数据库提示词管理仍为 403。在数据库面板打开时撤销角色，面板关闭，四个入口消失，四个请求均返回 403。
- **本机 3080**　只发布上述 6 个新版本。核对宿主机挂载、离线安装日志、归档 SHA-256 和已安装文件，内容与交付一致。使用管理员独立浏览器会话验证普通对话入口与状态、四个主页面及退出登录，未捕获页面错误。普通成员和 SSH 实测均在隔离环境完成。
- **测试维护**　调整 Chat 提示词、授权和持久化模拟，更新数据库、外观、归属和审批测试对私有路径或旧服务的引用。保留已有拒绝断言，补测命令撤权、记忆接口、网关与轨迹订阅。Chat 主套件在调整前修正夹具后和调整后均通过 32 项。网关命令、审批及归属测试也用原包和新包对照通过。

### 尚存的检查差异

1. `node --test tests/iam/tables.test.mjs` 通过 10/11。唯一失败点是 [ModelsPage.module.css](packages/dsh-plugin-core-models/src/client/pages/ModelsPage.module.css#L66) 的首尾单元格仍用 `border-radius` 简写，检查要求分别设置四角以兼容单单元格行。模型客户端构建产物与旧交付包 SHA-256 一致。保留现有样式和断言。
2. 直接对交付目录运行 `node scripts/check/packages.mjs` 会在 `compat-harness` 的旧 README 处停止。逐包比对还发现 `core-authentication` 的旧 README 也与工作区不同，兼容插件客户端另有两处依赖路径注释差异。在临时目录仅替换这两个插件为当前源码生成的包，保持其余 21 个交付包不变，同一检查通过 23/23。两个原交付包均未替换，实际部署组合通过上面的独立 Web 验证。
