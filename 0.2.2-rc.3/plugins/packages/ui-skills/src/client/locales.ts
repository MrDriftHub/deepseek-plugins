/** Locale-owned copy for the skill store and both upload/install interactions. */
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'

export const NS = 'workspace.skill-marketplace'

export const zh = {
  title: '技能', storeTab: '技能商店', personalTab: '技能管理', search: '搜索技能', uploadSkill: '上传技能', skillPackage: '技能包', icon: '图标',
  filterDownloads: '下载量', filterAll: '全部', filter100: '100 次以上', filter200: '200 次以上',
  filterStatus: '启用状态', filterEnabled: '已启用', filterDisabled: '已停用',
  sort: '排序', sortName: '名称', sortDownloads: '下载量', sortUses: '使用次数', sortInstalled: '安装时间',
  chooseZip: '选择 ZIP 文件', replace: '更换', upload: '上传', uploadIcon: '上传图标', close: '关闭',
  cancel: '取消', publish: '发布', publishing: '发布中…', published: '技能已发布。',
  install: '安装', installSkill: '安装「{name}」', installing: '安装中…', installed: '技能已安装。',
  previewLoading: '正在加载 SKILL.md…', previewFailed: '预览加载失败', previewTable: '表格',
  useCount: '使用 {count} 次', installCount: '安装 {count} 次',
  fileCount: '{count} 个文件', dateLocale: 'zh-CN', skillSwitch: '启用「{name}」', skillActions: '「{name}」的更多操作',
  preview: '预览', viewSkill: '查看', uninstall: '卸载', uninstalling: '卸载中…', uninstalled: '技能已卸载。',
  confirmUninstall: '卸载「{name}」？', uninstallDetail: '卸载将删除个人副本及其中的修改。',
  delete: '删除', deleting: '删除中…', deleted: '技能已从商店删除。', deleteFailed: '删除失败。',
  confirmDelete: '删除「{name}」？', deleteDetail: '从技能商店移除此技能，已安装的个人副本可继续使用。',
  skillEnabled: '技能已启用。', skillDisabled: '技能已停用。',
  personalEmpty: '还没有已安装的技能', personalLoadFailed: '页面加载失败', enableFailed: '更新技能状态失败。', uninstallFailed: '卸载失败。',
  loading: '正在加载技能…', empty: '还没有已发布的技能', noResults: '没有找到匹配的技能',
  loadFailed: '页面加载失败', refreshFailed: '刷新失败', expired: '登录已失效', forbidden: '你没有执行此操作的权限。',
  invalidZip: '请选择包含有效 SKILL.md 的 ZIP 技能包。', packageSize: '技能包超过允许大小。',
  invalidIcon: '请选择不超过 256 KB 的 PNG、JPEG 或 WebP 图标。',
  publishFailed: '发布失败。', installFailed: '安装失败。',
  conflict: '已有同名技能。', installationConflict: '技能目录与安装记录不一致。', removedRelease: '此版本已下架，请上传新版本。',
  unavailable: '技能商店暂时不可用', missing: '技能已不可用。',
}

export const en: Record<keyof typeof zh, string> = {
  title: 'Skills', storeTab: 'Skill store', personalTab: 'Manage skills', search: 'Search skills', uploadSkill: 'Upload skill', skillPackage: 'Skill package', icon: 'Icon',
  filterDownloads: 'Downloads', filterAll: 'All', filter100: '100 or more', filter200: '200 or more',
  filterStatus: 'Skill status', filterEnabled: 'Enabled', filterDisabled: 'Disabled',
  sort: 'Sort by', sortName: 'Name', sortDownloads: 'Downloads', sortUses: 'Uses', sortInstalled: 'Installed on',
  chooseZip: 'Choose ZIP file', replace: 'Replace', upload: 'Upload', uploadIcon: 'Upload icon', close: 'Close',
  cancel: 'Cancel', publish: 'Publish', publishing: 'Publishing…', published: 'Skill published.',
  install: 'Install', installSkill: 'Install “{name}”', installing: 'Installing…', installed: 'Skill installed.',
  previewLoading: 'Loading SKILL.md…', previewFailed: 'Could not load preview', previewTable: 'Table',
  useCount: 'Uses {count}', installCount: 'Installs {count}',
  fileCount: 'Files {count}', dateLocale: 'en-US', skillSwitch: 'Enable “{name}”', skillActions: 'More actions for “{name}”',
  preview: 'Preview', viewSkill: 'View', uninstall: 'Uninstall', uninstalling: 'Uninstalling…', uninstalled: 'Skill uninstalled.',
  confirmUninstall: 'Uninstall “{name}”?', uninstallDetail: 'Uninstalling deletes your personal copy and any local changes.',
  delete: 'Delete', deleting: 'Deleting…', deleted: 'Skill removed from the store.', deleteFailed: 'Could not remove the skill.',
  confirmDelete: 'Delete “{name}”?', deleteDetail: 'This removes the skill from the store. Existing personal installations remain available.',
  skillEnabled: 'Skill enabled.', skillDisabled: 'Skill disabled.',
  personalEmpty: 'No installed skills yet', personalLoadFailed: 'Could not load page', enableFailed: 'Could not update the skill.', uninstallFailed: 'Could not uninstall the skill.',
  loading: 'Loading skills…', empty: 'No published skills yet', noResults: 'No matching skills',
  loadFailed: 'Could not load page', refreshFailed: 'Refresh failed', expired: 'Your session has expired', forbidden: 'You do not have permission for this action.',
  invalidZip: 'Choose a ZIP skill package containing a valid SKILL.md.', packageSize: 'The skill package exceeds the size limit.',
  invalidIcon: 'Choose a PNG, JPEG, or WebP icon up to 256 KB.',
  publishFailed: 'Could not publish the skill.', installFailed: 'Could not install the skill.',
  conflict: 'A skill with the same name already exists.', installationConflict: 'The skill directory does not match the installation record.', removedRelease: 'This version was removed. Upload a new version.',
  unavailable: 'The skill store is temporarily unavailable', missing: 'This skill is no longer available.',
}

export type MarketKey = keyof typeof zh
export type MarketTranslate = Translate<MarketKey>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'workspace.skill-marketplace': MarketKey }
}
