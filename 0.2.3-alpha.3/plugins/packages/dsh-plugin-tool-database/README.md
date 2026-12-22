# dsh-plugin-tool-database

DSH PostgreSQL 插件：原生侧栏菜单、持久连接管理、多 Schema 表浏览、字段详情、数据预览与 SQL 查询。

## 本地开发准备

适配版本见 [version](version)。本包为私有包，来源与使用权说明见 [LICENSE](LICENSE)。

安装工作区依赖后，从本版本目录运行以下命令。打包时使用 `plugins/.cache/packages` 暂存，核验后的交付包移入 `docker/plugins/`，并清理同名旧包及过期缓存。

```sh
pnpm --dir plugins --filter dsh-plugin-tool-database run build
pnpm --dir plugins --filter dsh-plugin-tool-database run check
pnpm --dir plugins --filter dsh-plugin-tool-database run pack
pnpm --dir plugins run check:packages --built dsh-plugin-tool-database
```

本地回归测试在构建后运行 `node --test plugins/tests/tool_databases/*.test.mjs`，覆盖管理接口、页面撤权、对话工具与提示词。

## 目录与入口

[构建脚本](scripts/build.mjs) 将 [Host 入口](src/index.ts) 和 [客户端入口](src/client/index.tsx) 分别打包为 `lib/index.js` 和 `lib/client.js`。Host 装配权限、存储、请求生命周期和系统提示词，客户端按当前会话的权限挂载菜单和 `main` 面板。图表和提示词等辅助构建产物沿用原文件名。

| 源码位置 | 职责 |
|---|---|
| [server/settings](src/server/settings/) | 校验连接和提示词输入，管理连接密文及两条独立的配置写入队列 |
| [server/query](src/server/query/) | 执行 PostgreSQL 查询和目录读取，共用 SQL 安全检查与表范围校验 |
| [server/audit.ts](src/server/audit.ts) | 向可选服务 `monitoring.events` 提交页面和问答工具的操作记录，不改变访问控制或执行结果 |
| [server/http](src/server/http/) | 处理同源管理请求，检查来源、当前 Peer 和操作权限 |
| [server/tools](src/server/tools/) | 注册 `db_connections`、`db_schema`、`db_query` 和 `db_chart`，组织错误提示和图表输出 |
| [contracts](src/contracts/) 与 [shared](src/shared/) | 前者定义连接及持久化类型，后者提供两端共用的权限标识、提示词规则和图表样式参数 |
| [client/panel](src/client/panel/)、[connections](src/client/connections/) 和 [catalog](src/client/catalog/) | 主面板与预览、连接与提示词配置、表和函数目录 |
| [client/charts](src/client/charts/) | 渲染预览和对话图表，在浏览器中清理图表选项并适配主题 |
| [client/components](src/client/components/) 与 [client/styles](src/client/styles/) | 插件内复用的选择器、详情弹窗和面板样式 |

## 使用说明

获得查看连接权限的用户从左侧栏「数据库查询」进入连接卡片页。

### 安全审计

SQL 记录包括业务语句和实际发送给 PostgreSQL 驱动的语句序列。问答工具带上会话、调用及根调用标识，用于关联模型调用和嵌套工具。提交、完成状态分别表示业务语句已交给驱动、已取得结果，不能据此判定事务是否提交。结构查询和附带的样例查询分别记录，按 `statementIndex` 标识先后顺序。驱动握手和数据库内部执行不在范围内。

审计保留 SQL 请求原文、只读模式、查询限制、驱动命令以及本次查询实际返回的全部行列，沿用业务查询本身的行数、单元格和输出字节限制。`columns` 与 `rows` 按位置对应，重名列不会互相覆盖。结果中的 `truncated` 和 `truncatedBytes` 反映查询本身的截断情况。

监控中心按执行标识关联数据库工具的实际输出，仅在工具成功且未检测到凭据时记录输出正文。内部关联标识不落库。命中凭据的语句不保存原文和行集，敏感列或值被隐藏时不重复保存文本输出。连接密码、证书及驱动原始异常对象不写入审计。分配安全审计页面权限时需考虑完整业务数据的访问范围。

### 连接本机 PostgreSQL

当 Harness 和 PostgreSQL 运行在同一台 Docker Desktop 上时，在「设置 → 连接信息 → 编辑」中把主机填写为 `host.docker.internal`，端口填写为 PostgreSQL 已发布的宿主机端口，例如 `5432`。Docker 重启时可能重新分配容器 IP。若「表与视图」和「函数与存储过程」同时加载失败，先检查这条连接的主机和端口。修改连接目标后，重新填写该数据库的密码，点击「测试」，通过后保存。[Docker Desktop 网络说明](https://docs.docker.com/desktop/features/networking/networking-how-tos/#connect-a-container-to-a-service-on-the-host)

### 数据库提示词

- 在列表页打开「提示词」设置所有启用连接共用的数据库使用指引、业务口径和回答要求，每项最多 4000 字。首次配置使用[默认指引](defaults/database-guide.md)。清空保存后对应项不再注入。「恢复默认」将指引还原并清空另外两项，点击「保存」后生效。
- 在单个连接的「设置」中填写业务描述（最多 300 字）和使用指引（最多 4000 字），点击「保存」。空框中的示例可用 Tab 填入。连接开关单独生效，测试、编辑和删除在「连接信息」中。
- Host 组装系统提示词时只列出已启用的连接，按连接附上访问范围和非空的描述、指引，最后追加一次共用提示词。没有启用的连接时整段省略。提示词会随上下文发送给模型，请勿填写密码等敏感内容。数据库访问仍受工具权限和数据库账号权限约束。

### 数据、权限与运行边界

- 连接配置和模型提示词通过 [`persistence.databaseTool`](src/contracts/persistence.ts) 分别按版本保存。密码经 AES-256-GCM 加密，绑定目标连接。恢复时需要同时保留数据库和独立保管的 环境密钥 `DSH_DATABASE_TOOL_ENCRYPTION_KEY`。列表响应过滤密码字段。表、视图、函数和查询结果以 PostgreSQL 为准。
- `database.connections` 控制「数据库查询」入口及同源管理接口。获授权后可管理连接、维护提示词、查看目录和执行查询。撤权时关闭面板、取消查询，排队写入时复核授权。
- 所有已批准且启用的账号可在本人对话中使用数据库工具。表范围、数据库账号权限、`allowWrite` 和 `allowDangerousWrite` 对所有请求继续生效。
- 配置保存影响同一 Host 的后续请求。请求断开、当前操作失去授权或插件卸载时取消进行中的查询。撤权无法撤回已提交的写入。卸载会等待配置写入队列完成。
- 新建连接时客户端为当前草稿生成 UUID v4，测试、保存和重试使用同一标识。列表与详情以数据库名显示这类连接。Host 继续校验标识、目标参数和密码复用条件。表单提交失败时保留草稿，可从原按钮重试。
- 连接详情的筛选、范围草稿和预览页签由客户端管理。保存范围经同源连接接口修改指定连接的 `tables`，由 Host 在写入队列内校验并合并。空范围仍表示全部可见。用于目录、字段和数据预览的查询在 Host 执行，继续执行各自的访问范围检查。关闭预览会取消其未完成的请求。
- 数据预览每次请求由 Host 返回最多 20 行。客户端固定列宽，常规视口显示表头和 10 行，表内支持横向和纵向滚动。悬浮和双击复制使用已返回的完整单元格值，复制写入当前浏览器的剪贴板。Host 继续负责预览上限和截断标记。
- 字段注释复用数据预览的悬浮查看和本机剪贴板交互。图表指标从当前预览的数值列内选择，选中状态和图表绘制由浏览器管理。
- 函数详情使用当前连接已读取的目录数据，双击复制写入本机剪贴板。连接设置继续通过现有 Host 接口读取、测试和修改当前连接。清除密码先写入表单草稿，保存时由 Host 处理，修改连接目标时仍按目标校验密码。
- 首页连接卡片使用 Host 返回的连接和模型范围，浏览器按数据库名或启用状态组织列表。页头的刷新使用现有连接列表接口，卡片菜单使用当前连接的测试、编辑和删除流程。

子智能体执行数据库工具时，通过 `platform.sessionOwnership.accountOfToolSession` 核验活动委派的账号。未绑定、离线历史或归属失效时拒绝执行。沿用账号校验、连接策略、审批及写入限制，审计槽位不参与授权。
