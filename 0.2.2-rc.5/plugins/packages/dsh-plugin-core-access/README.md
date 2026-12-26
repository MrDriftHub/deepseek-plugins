# 角色与权限

在「用户管理 → 角色与权限」定义角色名称、本人可用权限和允许授予的权限。到「组织」页，打开组织节点的三点菜单，选择「分配」。账号从直接所属组织获得有效权限的并集。删除角色会撤回所有组织对该角色的分配。

组织选择角色时只提交角色标识列表。服务端根据当前组织树确定管理范围，包括本组织及其所有下级。角色持有人只能执行已授权的操作，不能据此管理上级、同级或其他组织树。下级成员不会自动获得上级角色。一个角色可在多个组织复用，修改它时需要覆盖全部受影响的组织。

客户端通过 Cordis 服务 `access.management.execute` 访问同源接口 `POST /api/user-management`。服务端 `access.management` 核验请求身份和权限，通过 `identity.directory` 和 `authentication.accounts` 读取或提交变更。停用用户管理界面不会解除服务端校验。

部署管理员负责首次授权。受委托成员必须同时具有相应的管理权限和目标组织内的可授予权限。服务端记录权限配置、组织授权及添加成员的来源。上游权限撤回后重新计算授权链，保留仍然有效的独立来源。

未授权时，受控的业务页面和接口默认关闭。部署管理员获得全部已登记权限。角色仅配置一级导航与二级页签。勾选页签时自动勾选入口，取消入口时同时取消所属页签。获授权后可使用该页全部操作。「允许授予」限制受委托管理员可以分配的页面。资源所属账号、知识库访问范围和数据库写入开关由业务插件继续核验。业务角色不改变平台管理员身份、SSH 账号或会话归属。

## 业务插件接入

在服务端声明自己的权限树，根节点用于分组。路径由各级小写英文、数字及短横线组成的 ID 拼接。同名根节点、重复路径及无效节点会拒绝整次注册。

```js
ctx.inject(['access.permissions'], scope => {
  const registry = scope.get('access.permissions')
  scope.effect(() => registry.register({
    id: 'reports', label: '报表', children: [
      { id: 'view', type: 'page', label: '报表', children: [
        { id: 'summary', type: 'page', label: '汇总' },
      ] },
    ],
  }))
})
```

服务端用 `ctx.get('access.authorize')?.can(peer, 'reports.view.summary') === true` 校验网关签发的当前请求身份，拒绝后不读取资源。耗时请求监听 `access/changed` 重新判定，在返回数据或写入前再次检查。后台采集与权限注册分别管理生命周期。

服务端处理已核实归属的智能体调用时，可用 `canAccount(accountId, key)` 核验账号权限。账号 ID 只能来自已认证的会话或宿主的资源归属服务。仅供部署管理员使用的节点标记 `deploymentOnly: true`，角色不能授予这些权限。

客户端注入 `access.state`，用 `when(key, mount)` 在授权时注册入口、撤权时释放。页面内通过 `can(key)` 和 `subscribe(refresh)` 控制页面、按钮和已打开的内容，卸载时调用订阅返回的注销函数。服务端只推送当前会话的有效权限，断开时客户端清空授权。移除插件时自动注销目录项，已有角色中失效的授权可在编辑时移除。重新注册同一标识会恢复已有授权，标识不得改作其他用途。

## 存储与构建

通过 [`persistence.iam` 第一版](src/contracts/persistence.ts)的 `access.load()` 和 `access.save(transaction, previous, next)` 读写角色定义、组织分配与授权来源。纯目录或授权操作使用 `persistence.iam.transaction`。涉及账号时由认证插件在账号写入期间传递同一事务凭据。`access.management` 协调 `identity.directory` 与 `authentication.accounts`，校验当前会话、角色及目录修订号。成员操作另校验账号版本。通过 `monitoring.events` 记录管理操作。运行 `pnpm run check`、`pnpm run build` 和 `pnpm run pack`。

## 服务与状态

| 接口 | 调用方式 |
| --- | --- |
| `access.permissions` | 业务插件调用 `register(tree)` 登记权限，卸载时执行返回的注销函数 |
| `access.authorize` | 当前请求用 `can(peer, key, target?)`，已核验账号归属的后台任务用 `canAccount(accountId, key, target?)`。指定组织范围时传 `{ scope: organizationId }` |
| `access.roles` | `list`、`create`、`rename`、`configure`、`delete` |
| `access.assignments` | `list` 查询组织和可选角色，`replace` 替换指定组织的角色集合 |
| `access.management` 服务端 | `readMembers`、`readOrganizations`、`readRoles`、`readPermissions` 和 `execute` 共用 [校验与提交逻辑](src/server/management/transaction.js) |
| `access.tickets` | 仅公开 `consume`。单次操作凭证由协调器在进程内签发，限定服务和动作，调用返回即失效 |
| `access.state` 客户端 | `getSnapshot` 返回 `ready`、`revision` 和 `keys`。`can` 查询展示权限，`when` 管理入口生命周期，`subscribe` 订阅更新 |
| `access.management` 客户端 | `execute` 读写，`subscribe` 接收需要刷新的页签权限键 |

[命令契约](src/contracts/management.js) 支持 `read` 按 `members`、`organizations`、`roles`、`permissions` 分区读取。服务端仅返回调用人可见的数据。写入带上 `revision` 与 `directoryRevision`，账号操作还需目标账号版本。版本冲突返回 HTTP 409。目录与账号分别由 `identity.directory`、`identity.memberships` 和 `authentication.accounts` 操作，授权插件只持久化角色与分配。

服务端分别发布 `access/catalog-changed`、`access/roles-changed`、`access/assignments-changed`，业务消费者通过 `access/changed` 复核权限。[GET /api/access/events](src/server/routes/events.js) 按会话推送。权限或管理范围变化时推送有效权限键，普通数据变化用 `management` 事件提示重读可见页签。流中不携带账号明细、组织名单或角色配置。
