export const zh = {
  nav: '记忆管理', title: '记忆设置', compression: '上下文压缩', prompt: '提示词', model: '模型',
  window: '上下文窗口', output: '最大输出', unset: '未设置', auto: '自动压缩', threshold: '触发比例',
  buffer: '额外预留', bufferMode: '预留方式', automatic: '自动', manual: '手动',
  keep: '保留近期原文', keepMode: '原文保留方式', fraction: '按比例', fixed: '固定值',
  summary: '摘要模型', same: '跟随当前模型', unavailable: '模型不可用',
  limit: '摘要输出上限', retry: '压缩重试次数', overflow: '溢出重试次数', times: '次',
  trigger: '预计触发点', retained: '预计保留原文', off: '已关闭', unknown: '未配置可用模型',
  transfer: '待压缩的历史将发送给所选服务商。', editor: '摘要提示词',
  scope: '全站共用，留空使用官方提示词。', fill: '填入官方原文',
  reset: '重置', save: '保存', saved: '保存成功', failed: '保存失败', denied: '无权管理记忆设置',
  load: '记忆设置加载失败', conflict: '设置已被其他管理员修改，请保留草稿并重新打开设置。',
  invalid: '请检查压缩参数或模型配置。', capped: '触发点已扣除最大输出和额外预留。',
}
export type Translate = (key: keyof typeof zh) => string
export const en: Record<keyof typeof zh, string> = {
  nav: 'Memory management', title: 'Memory settings', compression: 'Context compaction', prompt: 'Prompt', model: 'Model',
  window: 'Context window', output: 'Max output', unset: 'Unset', auto: 'Auto-compaction', threshold: 'Trigger ratio',
  buffer: 'Extra headroom', bufferMode: 'Headroom mode', automatic: 'Auto', manual: 'Manual',
  keep: 'Keep recent messages', keepMode: 'Retention mode', fraction: 'Ratio', fixed: 'Fixed',
  summary: 'Summary model', same: 'Current model', unavailable: 'Model unavailable',
  limit: 'Summary output limit', retry: 'Compaction retries', overflow: 'Overflow retries', times: 'tries',
  trigger: 'Estimated trigger', retained: 'Estimated retention', off: 'Off', unknown: 'No models available',
  transfer: 'Conversation history will be sent to the selected provider.', editor: 'Summary prompt',
  scope: 'Applies to all models. Leave blank for the original prompt.', fill: 'Insert original prompt',
  reset: 'Reset', save: 'Save', saved: 'Saved', failed: 'Save failed', denied: 'Memory settings are restricted',
  load: 'Memory settings unavailable', conflict: 'Another administrator changed these settings. Copy your draft and reopen settings.',
  invalid: 'Check the policy and model limits.', capped: 'The trigger accounts for output and extra headroom.',
}
