import { createContext, useContext } from 'react'

export const NS = 'user-management'
export const zh = {
  title: '用户管理', members: '成员', directory: '组织', roles: '角色与权限', newOrg: '新增', assign: '分配角色',
  createUnder: '在「{name}」下新增组织', createRoot: '新增顶级组织', createChild: '新增下级组织', chooseOrg: '请选择组织',
  rename: '重命名', renameOrg: '重命名组织', move: '移动', moveOrg: '移动组织', assignAction: '分配', addAction: '添加',
  unit: '组织', fullName: '姓名', organization: '所属组织', role: '角色', status: '状态', operation: '操作',
  active: '正常', pending: '待审核', inactive: '已停用', all: '全部状态', filter: '筛选',
  peopleSearch: '搜索姓名或账号', roleSearch: '搜索角色名称', search: '搜索', more: '更多操作', new: '新建',
  noMembers: '暂无成员', noOrg: '暂无组织', noRoles: '暂无角色', noMatches: '没有匹配的结果',
  reset: '重置', password: '重置密码', approve: '通过', cancel: '注销', enable: '恢复', disable: '停用',
  cancelConfirm: '注销后该账号将无法登录，并退出所有组织。', resetConfirm: '密码将重置为初始密码，当前会话将失效。',
  disableConfirm: '停用后该账号将退出登录，保留组织关系。', enableConfirm: '恢复后该账号可重新登录，权限按当前所属组织生效。',
  close: '关闭', back: '取消', save: '保存', delete: '删除', configure: '设置', saved: '操作成功',
  orgName: '组织名称', parent: '上级组织', noParent: '无上级',
  add: '添加成员', remove: '移除', deleteOrg: '删除组织',
  createRole: '新建角色', renameRole: '重命名角色', deleteRole: '删除角色', roleName: '角色名称',
  permissions: '权限设置', use: '可用权限', grant: '可授予权限', account: '账号',
  pickedPeople: '已选 {n} 人', pickedRoles: '已选 {n} 个角色',
  function: '一级导航', action: '二级页签', usable: '可见', delegable: '允许授予',
  visit: '查看页面', locked: '超出可授予范围', lockedRole: '无权撤销该角色', confirm: '确认删除', affects: '将影响',
  items: ' 项', total: '共', rows: '条', size: '每页', pagination:'列表分页', prev: '上一页', next: '下一页', noApproval: '请先创建可管理的组织。',
  failed: '操作失败', unavailable: '暂时无法加载用户管理', expired: '登录已过期，请重新登录', denied: '没有权限执行此操作',
  invalid: '请检查填写内容', conflict: '数据已更新，请按最新内容重新操作', missing: '记录已不存在', duplicate: '名称已存在',
  children: '请先处理下级节点', occupied: '请先移出直属成员',
  permission: '请检查权限及上级页面的选择', cycle: '不能选择自己或下级组织作为上级', loading: '正在加载',
}
export const en: typeof zh = {
  title:'User management', members:'Members', directory:'Organizations', roles:'Roles and permissions', newOrg:'Add', assign:'Assign roles',
  createUnder:'Add an organization under “{name}”', createRoot:'Add top-level organization', createChild:'Add child organization', chooseOrg:'Select an organization',
  rename:'Rename', renameOrg:'Rename organization', move:'Move', moveOrg:'Move organization', assignAction:'Assign', addAction:'Add',
  unit:'Organization', fullName:'Name', organization:'Organizations', role:'Roles', status:'Status', operation:'Actions',
  active:'Active', pending:'Pending', inactive:'Disabled', all:'All statuses', filter:'Filter', peopleSearch:'Search names or accounts',
  roleSearch:'Search roles', search:'Search', more:'Actions', new:'New', noMembers:'No members', noOrg:'No organizations',
  noRoles:'No roles', noMatches:'No matches', reset:'Reset', password:'Reset password', approve:'Approve', cancel:'Close account',
  enable:'Enable', disable:'Disable', cancelConfirm:'This account will lose sign-in access and leave all organizations.',
  resetConfirm:'Reset to the initial password and end current sessions.', disableConfirm:'Sign out this account and keep its memberships.',
  enableConfirm:'Allow sign-in with current organization permissions.', close:'Close', back:'Cancel', save:'Save', delete:'Delete', configure:'Configure',
  saved:'Saved', orgName:'Organization name',
  parent:'Parent organization', noParent:'No parent',
  add:'Add members', remove:'Remove', deleteOrg:'Delete organization',
  createRole:'New role', renameRole:'Rename role',
  deleteRole:'Delete role', roleName:'Role name', permissions:'Permissions', use:'Available',
  grant:'Delegable', account:'Account', pickedPeople:'Selected members: {n}', pickedRoles:'Selected roles: {n}',
  function:'Navigation', action:'Tab', usable:'Visible', delegable:'Delegate', visit:'View page', locked:'Outside grantable permissions',
  lockedRole:'You cannot revoke this role', confirm:'Delete', affects:'will affect', items:' permissions',
  total:'Total', rows:'rows', size:'Per page', pagination:'Pagination', prev:'Previous', next:'Next', noApproval:'Create an organization first.',
  failed:'Action failed', unavailable:'User management is unavailable', expired:'Session expired. Sign in again.', denied:'Access denied',
  invalid:'Check the values', conflict:'Data changed. Review the latest version.', missing:'Record no longer exists', duplicate:'Name already in use',
  children:'Move child organizations first', occupied:'Remove direct members first',
  permission:'Check parent page permissions', cycle:'Invalid parent organization', loading:'Loading',
}
export const Words = createContext(zh)
export const useWords = () => useContext(Words)
export function failure(labels: typeof zh, code: string) {
  const key = code === 'members' ? 'occupied' : code === 'parent' ? 'cycle' : code
  return Object.prototype.hasOwnProperty.call(labels, key) ? labels[key as keyof typeof zh] : labels.failed
}
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { [NS]: 'title' }
}
