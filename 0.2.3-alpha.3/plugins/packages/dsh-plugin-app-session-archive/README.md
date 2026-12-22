# 数据管理

独立 DSH Bundle。提供个人会话的归档和恢复，支持单项、多选和在当前页签全选。中央服务启用生命周期能力时，已归档会话可逐项永久删除。基线为 DeepSeek Harness 0.2.3-alpha.3。需要中央 Profile 已装配 `dsh-plugin-core-authentication` 和 `dsh-plugin-core-gateway`、账号作用域工作区与会话控制器，以及会话持久化。

## 实现边界

入口使用 `sidebar.panellist`，内容使用同 ID 的 `main` 槽位，ID 为 `data-management`。侧栏使用 `archive.view`。未归档页 `archive.view.unarchived` 允许查看和归档，已归档页 `archive.view.archived` 允许查看、恢复和删除。至少有一项页面权限才显示入口。普通成员和管理员均只能管理本人会话。

| 操作 | 公开接口 | 权威资源与执行位置 |
| --- | --- | --- |
| 未归档和已归档列表 | `workspaces.list`、`sessions.list`，服务端 `workspace/follow`、`session/list`、`session/projections` | 中央工作区服务提供本账号工作区和归档 ID 集合，中央会话服务提供持久化摘要。列表缺少的标题和最近活动由会话服务被动补读，最多同时四项。浏览器合并并按最近活动倒序显示。 |
| 单项和批量归档 | 原版 Remote `workspace/archiveSession` | 账号工作区控制器校验具体会话归属，由工作区服务提交归档状态。运行中任务沿用原版拒绝语义。 |
| 单项和批量恢复 | 原版 Remote `workspace/unarchiveSession` | 账号工作区控制器校验具体会话归属，由工作区服务提交恢复状态。 |
| 单项删除 | 已登录首页的 `DSH_SESSION_DELETION_V1.available`，重连或缺少首屏状态时请求同源 `GET /session-deletion/v1`，确认后向 `POST /session-deletion/v1` 提交 `{sessionId}` | 中央生命周期服务校验账号和具体会话，通过会话目录与工作区订阅读回结果。 |

服务端沿用 `userAuth.identityOf` 和 `platform.sessionOwnership`。归档集合只含会话 ID，最近活动来自会话摘要。会话内容由会话持久化提供方管理，个人项目文件属于账号 SSH 执行作用域，附件属于带账号和会话作用域的附件服务。插件没有持久化状态或部署凭据，依赖失效时撤销当前面板，与会话写入无关的两类文件各由原服务负责。批量逐项调用同一个授权接口，失败只影响该项，已提交操作由工作区服务保存。操作期间可切换页签。每项等待回执最多 8 秒。超时后以本账号工作区和会话订阅核对结果，无法确认时在原页提示并支持重试。成功项进入目标页签，失败项留在原表格并保留勾选。

删除入口由服务端能力和会话授权投影共同决定。会话服务在已鉴权首页的 `webserver/index-inject` 槽位发布布尔值。打开面板和切换归档页签复用同一账号连接的状态，归档表格首次显示时一并呈现可用操作。重连时，插件在账号授权就绪后补读一次能力。确认框识别会话标题，服务端逐次核验身份、目标归属、归档状态、运行中任务和派生会话。同步完成后读取会话目录，已受理的后台删除由服务端继续执行。删除会话会撤销该会话的附件访问，SSH 工作区中的文件和附件原件保留。批量操作范围为归档和恢复。

中央生命周期能力通过 `DSH_SESSION_DELETION_ENABLED=true` 显式启用，使用 PostgreSQL 和原版 Web 的内存正文索引。服务端按会话清理其投影检查点。服务端能力探测未通过时，面板继续提供归档和恢复。

## 原版接口缺口

| 能力 | 0.2.3-alpha.3 的接口缺口 |
| --- | --- |
| 原版永久删除会话 | 原版缺少账号级生命周期入口。面板通过中央独立生命周期服务及已验证的持久化能力开放单项删除。 |
| 清空归档 | 依赖具备上述生命周期语义的按账号、逐会话授权的永久删除能力。 |
| 个人文件回收站 | 需要账号 SSH 作用域内的回收、列表、恢复和清理契约。 |
| 附件回收 | 需要附件服务提供作用域内的引用核对、安全回收及恢复契约。 |

正文搜索与递归 ZIP 导出的限制沿用 [owner-coverage.md](../dsh-plugin-core-gateway/owner-coverage.md)。

## 构建和发布

从本版本目录运行 `pnpm --dir plugins --filter dsh-plugin-app-session-archive run check`。本地有测试文件时，用相同方式运行 `test`。执行 `pnpm --dir plugins --filter dsh-plugin-app-session-archive run pack`，再用 `pnpm --dir plugins run check:packages --built dsh-plugin-app-session-archive` 核对归档。按[验收和交付流程](../../README.md#验收和交付)验证后放入 `docker/plugins/`。中央 3080 由主服务协调方安装。
