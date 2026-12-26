# 组织

「用户管理 → 组织」显示实际组织树。选中组织后点右侧「新增」创建下级，清空选择后点「新增」创建顶级组织。成员可直接属于多个组织。删除组织前先处理下级并移出直属成员。

目录服务维护组织和成员，权限服务维护组织选择的角色。移出成员只解除该组织的成员关系和对应授权。

| Cordis 服务或事件 | 用途 |
| --- | --- |
| `identity.memberships.snapshot()` | 返回修订号、组织标识、名称和上级标识 |
| `identity.memberships.forUser(accountId)` | 返回账号直接所属的组织标识 |
| `identity.directory` | `tree`、`get`、`ancestors`、`descendants`、`isDescendant` 只读组织结构，不含成员列表 |
| `identity.directory` 受控操作 | `snapshot` 读取完整快照。`create`、`rename`、`move`、`delete` 修改草稿，`commit` 校验后提交 |
| `identity.memberships` 受控操作 | `forOrganization` 查直属成员。`add`、`remove`、`removeAll` 修改成员关系草稿 |
| `identity/organizations-changed` | 组织结构或名称变化后发布目录修订号 |
| `identity/memberships-changed` | 直属成员关系变化后发布目录修订号 |

[目录服务](src/server/services/directory.js) 通过 `access.tickets.consume` 核销与操作匹配的服务端凭证。管理调用从 `access.management` 进入。组织操作、成员维护、层级查询分别在 [organizations.js](src/server/services/organizations.js)、[memberships.js](src/server/services/memberships.js) 和 [hierarchy.js](src/server/services/hierarchy.js)。

目录通过 [`persistence.iam` 第一版](src/contracts/persistence.ts)的 `identity.load()` 读取组织和成员，检查修订号、同级重名和父子循环。`identity.save(transaction, previous, next)` 在关联操作的事务内写入变化。提交成功后发布新快照，回滚时继续使用原快照。
