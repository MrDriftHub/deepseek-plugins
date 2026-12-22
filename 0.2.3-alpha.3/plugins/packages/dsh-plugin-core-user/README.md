# 用户管理

侧栏只保留「用户管理」一个入口。通过 `access.state` 显示当前账号有权使用的页签。角色设置只列出一级导航和二级页签，安全审计和轨迹跟踪分别标明全站查看与下载范围。

| 页签 | 操作 |
| --- | --- |
| 成员 | 待审核账号置顶。通过每行的三点菜单审核、注销、重置密码、停用或恢复账号 |
| 组织 | 选中节点后点页签右侧「新增」创建下级。点击树的空白处或在节点上按 Esc 清空选择后，「新增」创建顶级组织。节点菜单提供「重命名」「分配」「添加」「删除」。右侧「移除」只解除当前节点的成员关系 |
| 角色与权限 | 新建角色，在三点菜单重命名、设置权限或删除。删除前显示受影响的组织数，确认后撤回该角色 |

新增组织只填名称。可在管理范围内调整组织上级。「分配」按角色名称搜索，「添加」按姓名或账号搜索。两个弹窗均固定表头和操作区，滚动或改变搜索条件会保留勾选。

界面通过 Cordis 的 `access.state` 订阅当前账号权限，通过客户端 `access.management` 读取数据和提交操作。授权范围、成员资格和写入校验由各服务提供。停用此界面插件不影响认证、目录或权限服务。

## 页面索引

[槽位装配](src/client/slots/management.ts) 负责 `sidebar.panellist` 与 `main`。[管理页](src/client/pages/UserManagementPage.tsx) 组合以下模块。

| 页签 | 表格或树 | 弹窗 |
| --- | --- | --- |
| 成员 | [MemberTable](src/client/pages/members/MemberTable.tsx) | [成员操作](src/client/pages/members/MemberDialog.tsx) |
| 组织 | [OrganizationTree](src/client/pages/organizations/OrganizationTree.tsx) | [组织操作](src/client/pages/organizations/OrganizationDialog.tsx) · [分配角色与添加成员](src/client/pages/organizations/AssignRolesAndAddMembersDialog.tsx) |
| 角色与权限 | [RoleTable](src/client/pages/roles/RoleTable.tsx) | [角色操作](src/client/pages/roles/RoleDialog.tsx) · [配置权限](src/client/pages/roles/PermissionDialog.tsx) |

[useManagement](src/client/hooks/useManagement.ts) 维护页签、表单与请求状态，只读当前页签。列表刷新时保留已打开的草稿及其原始版本。权限或管理范围变化时取消请求并清空旧视图。插件不保存账号、组织或授权数据，也不注册管理 HTTP 路由。
