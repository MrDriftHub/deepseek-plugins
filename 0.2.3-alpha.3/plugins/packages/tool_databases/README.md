# tool_databases

DSH PostgreSQL 插件：原生侧栏菜单、持久连接管理、多 Schema 表浏览、字段详情、数据预览与 SQL 查询。

## 本地开发准备

适配版本见 [version](version)。本包为私有包，来源与使用权说明见 [LICENSE](LICENSE)。

安装工作区依赖后，从本版本目录运行以下命令。打包时使用 `plugins/.cache/packages` 暂存，核验后的交付包移入 `tgz/`，并清理同名旧包及过期缓存。

```sh
pnpm --dir plugins --filter dsh-plugin-tool_databases run build
pnpm --dir plugins --filter dsh-plugin-tool_databases run check
pnpm --dir plugins --filter dsh-plugin-tool_databases run pack
pnpm --dir plugins run check:packages --built tool_databases
```

客户端注册入口为 [`src/ui/client/index.tsx`](src/ui/client/index.tsx)，主面板为 [`src/ui/client/DbPanel.tsx`](src/ui/client/DbPanel.tsx)，界面样式为 [`src/ui/client/styles.ts`](src/ui/client/styles.ts)。管理员从侧栏「更多 → 数据库查询」进入连接卡片页。菜单和 `main` 面板根据当前会话授权一起挂载和卸载。

### 连接本机 PostgreSQL

当 Harness 和 PostgreSQL 运行在同一台 Docker Desktop 上时，在「设置 → 连接信息 → 编辑」中把主机填写为 `host.docker.internal`，端口填写为 PostgreSQL 已发布的宿主机端口，例如 `5432`。Docker 重启时可能重新分配容器 IP。若「表与视图」和「函数与存储过程」同时加载失败，先检查这条连接的主机和端口。修改连接目标后，重新填写该数据库的密码，点击「测试」，通过后保存。[Docker Desktop 网络说明](https://docs.docker.com/desktop/features/networking/networking-how-tos/#connect-a-container-to-a-service-on-the-host)

### 数据库提示词

- 在列表页打开「提示词」设置所有启用连接共用的数据库使用指引、业务口径和回答要求，每项最多 4000 字。首次配置使用[默认指引](defaults/database-guide.md)。清空保存后对应项不再注入。「恢复默认」将指引还原并清空另外两项，点击「保存」后生效。
- 在单个连接的「设置」中填写业务描述（最多 300 字）和使用指引（最多 4000 字），点击「保存」。空框中的示例可用 Tab 填入。连接开关单独生效，测试、编辑和删除在「连接信息」中。
- Host 组装系统提示词时只列出已启用的连接，按连接附上访问范围和非空的描述、指引，最后追加一次共用提示词。没有启用的连接时整段省略。提示词会随上下文发送给模型，请勿填写密码等敏感内容。数据库访问仍受工具权限和数据库账号权限约束。

### 数据、权限与运行边界

- 连接配置和模型提示词由插件 Host 持有，默认保存在 `DSH_HOME/storages`，未设置 `DSH_HOME` 时使用 `~/.dsh/storages`。列表响应过滤密码字段。表、视图、函数和查询结果以 PostgreSQL 为准。
- 浏览器经同源 `/plugins/dsh-db` 调用 Host。Host 先向平台 `userAuth` 服务核验当前会话的管理员身份和平台设置读写权限，再访问连接、目录、预览或提示词。排队的设置写入在实际执行前复核授权。SQL 由 Host 使用配置的数据库账号执行。
- 配置保存影响同一 Host 的后续请求。请求断开或插件卸载可取消进行中的查询，卸载会等待配置写入队列完成。
- 新建连接时客户端为当前草稿生成 UUID v4，测试、保存和重试使用同一标识。列表与详情以数据库名显示这类连接。Host 继续校验标识、目标参数和密码复用条件。表单提交失败时保留草稿，可从原按钮重试。
- 连接详情的筛选、范围草稿和预览页签由客户端管理。保存范围经同源连接接口修改指定连接的 `tables`，由 Host 在写入队列内校验并合并。空范围仍表示全部可见。用于目录、字段和数据预览的查询在 Host 执行，继续执行各自的访问范围检查。关闭预览会取消其未完成的请求。
- 数据预览每次请求由 Host 返回最多 20 行。客户端固定列宽，常规视口显示表头和 10 行，表内支持横向和纵向滚动。悬浮和双击复制使用已返回的完整单元格值，复制写入当前浏览器的剪贴板。Host 继续负责预览上限和截断标记。
- 字段注释复用数据预览的悬浮查看和本机剪贴板交互。图表指标从当前预览的数值列内选择，选中状态和图表绘制由浏览器管理。
- 函数详情使用当前连接已读取的目录数据，双击复制写入本机剪贴板。连接设置继续通过现有 Host 接口读取、测试和修改当前连接。清除密码先写入表单草稿，保存时由 Host 处理，修改连接目标时仍按目标校验密码。
- 首页连接卡片使用 Host 返回的连接和模型范围，浏览器按数据库名或启用状态组织列表。页头的刷新使用现有连接列表接口，卡片菜单使用当前连接的测试、编辑和删除流程。
