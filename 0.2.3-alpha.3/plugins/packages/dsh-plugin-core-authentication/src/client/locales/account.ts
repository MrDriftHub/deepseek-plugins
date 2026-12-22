export const NS = 'workspace.account-actions'

export const zh = {
  settings: '个人中心',
  username: '账号',
  displayName: '姓名',
  role: '账号类型',
  admin: '管理员',
  member: '成员',
  close: '关闭',
  changePassword: '修改密码',
  currentPassword: '当前密码',
  newPassword: '新密码',
  confirmPassword: '确认密码',
  passwordLength: '6–128 个字符',
  requiredField: '请填写{field}。',
  weakPassword: '密码不符合系统长度要求。',
  passwordMismatch: '两次输入的新密码不一致。',
  incorrectCurrentPassword: '当前密码不正确。',
  passwordRateLimited: '尝试次数过多，请稍后重试。',
  expired: '登录状态已失效，请重新登录。',
  actionFailed: '操作失败，请重试。',
  save: '保存',
  saving: '正在处理…',
  cancel: '取消',
  signOut: '退出登录',
  signingOut: '正在退出…',
  signOutFailed: '退出登录失败。',
} as const

export type AccountKey = keyof typeof zh

export const en: Record<AccountKey, string> = {
  settings: 'Personal center',
  username: 'Account',
  displayName: 'Name',
  role: 'Account type',
  admin: 'Administrator',
  member: 'Member',
  close: 'Close',
  changePassword: 'Change password',
  currentPassword: 'Current password',
  newPassword: 'New password',
  confirmPassword: 'Confirm password',
  passwordLength: '6–128 characters',
  requiredField: 'Enter {field}.',
  weakPassword: 'The password does not meet the system length requirement.',
  passwordMismatch: 'The new passwords do not match.',
  incorrectCurrentPassword: 'The current password is incorrect.',
  passwordRateLimited: 'Too many attempts. Try again later.',
  expired: 'Your session has expired. Please sign in again.',
  actionFailed: 'The operation failed. Please retry.',
  save: 'Save',
  saving: 'Working…',
  cancel: 'Cancel',
  signOut: 'Sign out',
  signingOut: 'Signing out…',
  signOutFailed: 'Sign-out failed.',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'workspace.account-actions': AccountKey }
}
