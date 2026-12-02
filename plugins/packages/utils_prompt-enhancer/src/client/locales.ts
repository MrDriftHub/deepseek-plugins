/**
 * Client dictionaries for the enhancer's composer seat and its Settings form.
 * Every user-visible string lives here so no component carries literal copy.
 * @module prompt-enhancer/client/locales
 */

/** Translation seat handed to components. */
export type Translate = (key: string, params?: Record<string, string | number>) => string

/** Dictionary namespace registered with the Client locale service. */
export const NS = 'prompt-enhancer'

const zh = {
  'button.label': '提示词',
  'status.failed': '优化失败',
  'status.changed': '草稿已修改，优化结果未覆盖',
  'status.suggestFailed': '生成建议失败',
  'status.suggestTimeout': '生成建议超时',
  'status.noSuggestion': '当前对话没有可用建议',
  'error.authenticationRequired': '登录已失效',
  'error.forbidden': '当前账号无权操作',
  'error.noModel': '当前会话没有可用模型',
  'error.textTooLong': '草稿超过长度上限',
  'error.rateLimited': '操作过于频繁',

  'settings.nav': '提示词优化',
  'settings.loading': '正在加载设置',
  'settings.unavailable': '页面加载失败',
  'settings.readOnly': '设置为只读',
  'settings.confirm': '确定',
  'settings.saving': '保存中…',
  'settings.cancel': '取消',
  'settings.saved': '保存成功',
  'settings.conflict': '设置已变更',
  'settings.failed': '保存失败',
  'settings.invalidNumber': '{field} 需要是数字',
  'settings.emptyUsesDefault': '留空使用内置默认值',
  'settings.systemPrompt': '改写提示词',
  'settings.suggestPrompt': '生成建议提示词',
  'settings.provider': '辅助模型供应商',
  'settings.model': '模型',
  'settings.followDefault': '跟随当前会话模型',
  'settings.modelLoading': '正在读取模型…',
  'settings.modelLoadFailed': '无法读取模型列表',
  'settings.modelPartial': '部分供应商的模型暂不可用',
  'settings.modelEmpty': '目前没有可用模型',
  'settings.modelUnavailable': '{model}（当前不可用）',
  'settings.reasoningEffort': '推理等级',
  'settings.effortDefault': '模型默认',
  'settings.hoverSuggest': '悬停生成建议',
  'settings.hoverDelayMs': '悬停延迟（毫秒）',
  'settings.enhanceOnTab': 'Tab 触发优化',
  'settings.maxSuggestChars': '建议字数上限',
  'settings.includeHistory': '附带最近对话',
  'settings.historyMessages': '历史条数',
  'settings.historyMessageChars': '每条历史上限（字符）',
  'settings.maxInputChars': '草稿上限（字符）',
  'settings.maxOutputTokens': '输出上限（tokens）',
  'settings.temperature': '温度',
  'settings.timeoutMs': '超时（毫秒）',
}

const en = {
  'button.label': 'Prompt',
  'status.failed': 'Could not enhance the draft',
  'status.changed': 'The draft changed, so the result was not applied',
  'status.suggestFailed': 'Could not suggest a message',
  'status.suggestTimeout': 'The suggestion timed out',
  'status.noSuggestion': 'There is no suggestion for this conversation',
  'error.authenticationRequired': 'Your session has expired',
  'error.forbidden': 'This account does not have permission',
  'error.noModel': 'This conversation has no available model',
  'error.textTooLong': 'The draft exceeds the length limit',
  'error.rateLimited': 'Too many requests',

  'settings.nav': 'Prompt Enhancer',
  'settings.loading': 'Loading settings',
  'settings.unavailable': 'Could not load the page',
  'settings.readOnly': 'Settings are read-only',
  'settings.confirm': 'Confirm',
  'settings.saving': 'Saving…',
  'settings.cancel': 'Cancel',
  'settings.saved': 'Settings saved',
  'settings.conflict': 'Settings have changed',
  'settings.failed': 'Could not save settings',
  'settings.invalidNumber': '{field} must be a number',
  'settings.emptyUsesDefault': 'Leave empty for the built-in default',
  'settings.systemPrompt': 'Rewrite instruction',
  'settings.suggestPrompt': 'Suggestion instruction',
  'settings.provider': 'Auxiliary provider',
  'settings.model': 'Model',
  'settings.followDefault': 'Follow the conversation model',
  'settings.modelLoading': 'Reading models…',
  'settings.modelLoadFailed': 'Could not load the model list',
  'settings.modelPartial': 'Some providers are unavailable',
  'settings.modelEmpty': 'No models are currently available',
  'settings.modelUnavailable': '{model} (unavailable)',
  'settings.reasoningEffort': 'Reasoning level',
  'settings.effortDefault': 'Model default',
  'settings.hoverSuggest': 'Suggest on hover',
  'settings.hoverDelayMs': 'Hover delay (ms)',
  'settings.enhanceOnTab': 'Tab triggers a rewrite',
  'settings.maxSuggestChars': 'Suggestion length cap',
  'settings.includeHistory': 'Include recent turns',
  'settings.historyMessages': 'History messages',
  'settings.historyMessageChars': 'Characters per message',
  'settings.maxInputChars': 'Draft cap (characters)',
  'settings.maxOutputTokens': 'Output cap (tokens)',
  'settings.temperature': 'Temperature',
  'settings.timeoutMs': 'Timeout (ms)',
}

/** Dictionaries by locale code. */
export const dictionaries: Record<string, Record<string, string>> = { zh, en }
