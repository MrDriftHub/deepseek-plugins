# tool_databases

DSH PostgreSQL 插件：原生侧栏菜单、持久连接管理、多 Schema 表浏览、字段详情、数据预览与 SQL 查询。

## 本地开发准备

源码取自 `plugins/tgz/dsh-plugin-dsh-db-0.8.27.tgz` 的 source map。归档的 SHA-256 为 `3474231cece72d84954d9c14120fd1e06cf501e03ac77f912f112ce6d3db2062`。恢复了 37 个插件源码文件和 1 个面板公共样式文件。公共样式归入本包，客户端的引用路径随之调整。为适配工作区 DSH `0.2.2-rc.3` 和 React 18 的类型声明，调整了 Host `webServer` 声明与返回按钮的引用类型。构建脚本和类型检查配置在本次补齐，原测试源码未随包提供。

开发版本按工作区格式由 DSH 基线和插件版本组成，以 [`version`](version) 为准。原归档未提供插件许可证，本包按私有包管理。[包图标](icon.svg)是本工作区绘制的数据库图标。

安装工作区依赖后，从项目根目录运行以下命令。打包时使用 `plugins/.cache/packages` 暂存，核验后的交付包移入 `plugins/tgz`，并清理同名旧包及过期缓存。

```sh
pnpm --dir plugins --filter dsh-plugin-tool_databases run build
pnpm --dir plugins --filter dsh-plugin-tool_databases run check
pnpm --dir plugins --filter dsh-plugin-tool_databases run pack
node plugins/scripts/check-packages.mjs tool_databases
```

客户端注册入口为 [`src/ui/client/index.tsx`](src/ui/client/index.tsx)，主面板为 [`src/ui/client/DbPanel.tsx`](src/ui/client/DbPanel.tsx)，界面样式为 [`src/ui/client/styles.ts`](src/ui/client/styles.ts)。管理员从侧栏「更多 → 数据库查询」进入连接卡片页。菜单和 `main` 面板根据当前会话授权一起挂载和卸载。

### 数据、权限与运行边界

- 连接配置和模型提示词由插件 Host 持有，默认保存在 `DSH_HOME/storages`，未设置 `DSH_HOME` 时使用 `~/.dsh/storages`。列表响应过滤密码字段。表、视图、函数和查询结果以 PostgreSQL 为准。
- 浏览器经同源 `/plugins/dsh-db` 调用 Host。Host 先向平台 `userAuth` 服务核验当前会话的管理员身份和平台设置读写权限，再访问连接、目录、预览或提示词。排队的设置写入在实际执行前复核授权。SQL 由 Host 使用配置的数据库账号执行。
- 配置保存影响同一 Host 的后续请求。请求断开或插件卸载可取消进行中的查询，卸载会等待配置写入队列完成。源码恢复阶段只涉及本地开发目录。
- 新建连接时客户端为当前草稿生成 UUID v4，测试、保存和重试使用同一标识。列表与详情以数据库名显示这类连接。Host 继续校验标识、目标参数和密码复用条件。表单提交失败时保留草稿，可从原按钮重试。
- 连接详情的筛选、范围草稿和预览页签由客户端管理。保存范围经同源连接接口修改指定连接的 `tables`，由 Host 在写入队列内校验并合并。空范围仍表示全部可见。用于目录、字段和数据预览的查询在 Host 执行，继续执行各自的访问范围检查。关闭预览会取消其未完成的请求。
- 数据预览每次请求由 Host 返回最多 20 行。客户端固定列宽，常规视口显示表头和 10 行，表内支持横向和纵向滚动。悬浮和双击复制使用已返回的完整单元格值，复制写入当前浏览器或桌面端的剪贴板。Host 继续负责预览上限和截断标记。
- 字段注释复用数据预览的悬浮查看和本机剪贴板交互。图表指标从当前预览的数值列内选择，选中状态和图表绘制由浏览器管理。
- 函数详情使用当前连接已读取的目录数据，双击复制写入本机剪贴板。连接设置继续通过现有 Host 接口读取、测试和修改当前连接。清除密码先写入表单草稿，保存时由 Host 处理，修改连接目标时仍按目标校验密码。
- 首页连接卡片使用 Host 返回的连接和模型范围，浏览器按数据库名或启用状态组织列表。页头的刷新使用现有连接列表接口，卡片菜单使用当前连接的测试、编辑和删除流程。
