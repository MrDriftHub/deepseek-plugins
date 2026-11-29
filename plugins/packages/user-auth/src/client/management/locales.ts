import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'

export const NS = 'workspace.user-management'
export const zh = {
  title: '用户管理',
  all: '全部', pending: '待审核', available: '可用', rejected: '已拒绝', disabled: '已禁用',
  search: '搜索用户', statuses: '筛选状态', roles: '筛选身份', allRoles: '全部身份', admin: '管理员', member: '普通用户',
  statusFilterLabel: '状态：', roleFilterLabel: '身份：',
  displayName: '用户名', role: '角色', approval: '审核状态', usage: '使用状态', createdAt: '创建时间', actions: '操作',
  approved: '已通过', enabled: '正常', unopened: '未开通', actionsFor: '{name} 的操作',
  authorize: '授权', revoke: '注销', reset: '重置密码', delete: '删除',
  initialPassword: '设置初始密码', initialPasswordInput: '初始密码', initialPasswordSaved: '初始密码已更新。',
  initialPasswordRequired: '请填写初始密码。', passwordLength: '6–128 个字符', save: '保存',
  total: '共 {count} 条', pageSize: '每页条数', perPage: '每页 {count} 条', previous: '上一页', next: '下一页', page: '第 {page} 页', pagination: '用户列表分页',
  loading: '正在加载用户…', empty: '暂无符合条件的用户',
  loadFailed: '页面加载失败', identityFailed: '页面加载失败', refreshFailed: '用户列表刷新失败',
  forbidden: '403 · 没有用户管理权限', expired: '登录状态已失效，请重新登录。',
  conflict: '该账号已被其他管理员更新。',
  lastAdmin: '至少需要保留一位可用的管理员。', invalidState: '账号状态已变化。',
  protectedAccount: '此账号受保护。', actionFailed: '操作失败', saved: '账号已更新。',
  weakPassword: '密码不符合系统长度要求。',
  cancel: '取消', saving: '正在处理…',
  confirmRevoke: '注销「{name}」？', revokeDetail: '现有登录将结束，重新授权后可恢复访问。',
  confirmDelete: '删除「{name}」？', deleteDetail: '账号将被移除，现有登录将结束。历史工作区数据保留。',
  confirmReset: '重置「{name}」的密码？', resetDetail: '密码将恢复为统一的初始密码，现有登录将结束。工作区和历史记录保留。',
  dateLocale: 'zh-CN',
} as const
export const en: Record<keyof typeof zh, string> = {
  title: 'User management',
  all: 'All', pending: 'Pending', available: 'Available', rejected: 'Rejected', disabled: 'Disabled',
  search: 'Search users', statuses: 'Filter by status', roles: 'Filter by role', allRoles: 'All roles', admin: 'Administrator', member: 'Member',
  statusFilterLabel: 'Status:', roleFilterLabel: 'Role:',
  displayName: 'Display name', role: 'Role', approval: 'Approval', usage: 'Availability', createdAt: 'Created', actions: 'Actions',
  approved: 'Approved', enabled: 'Active', unopened: 'Not activated', actionsFor: 'Actions for {name}',
  authorize: 'Authorize', revoke: 'Revoke access', reset: 'Reset password', delete: 'Delete',
  initialPassword: 'Set initial password', initialPasswordInput: 'Enter a new initial password', initialPasswordSaved: 'Initial password updated.',
  initialPasswordRequired: 'Enter the initial password.', passwordLength: '6–128 characters', save: 'Save',
  total: '{count} total', pageSize: 'Rows per page', perPage: '{count} per page', previous: 'Previous page', next: 'Next page', page: 'Page {page}', pagination: 'User list pagination',
  loading: 'Loading users…', empty: 'No matching users',
  loadFailed: 'Page failed to load', identityFailed: 'Page failed to load', refreshFailed: 'Could not refresh the user list',
  forbidden: '403 · User management access denied', expired: 'Your session has expired. Please sign in again.',
  conflict: 'Another administrator updated this account.',
  lastAdmin: 'At least one active administrator must remain.', invalidState: 'The account state changed.',
  protectedAccount: 'This account is protected.', actionFailed: 'Operation failed', saved: 'Account updated.',
  weakPassword: 'The password does not meet the system length requirement.',
  cancel: 'Cancel', saving: 'Working…',
  confirmRevoke: 'Revoke access for “{name}”?', revokeDetail: 'Active sign-ins end. You can restore access by authorizing this account again.',
  confirmDelete: 'Delete “{name}”?', deleteDetail: 'The account will be removed and active sign-ins will end. Workspace history is kept.',
  confirmReset: 'Reset the password for “{name}”?', resetDetail: 'The password will return to the shared initial password, and active sign-ins will end. Workspace history is kept.',
  dateLocale: 'en-US',
}
export type ManagementKey = keyof typeof zh
export type ManagementTranslate = Translate<ManagementKey>
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'workspace.user-management': ManagementKey }
}
