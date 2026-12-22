type Identity = { mode: 'default' | 'custom'; text: string }
export type Prompts = { framework: Identity; assistant: Identity; additional: string }
export type Target = 'ordinary' | 'workspace'
export const maxPromptLength = 8192

// Empty identities keep the host section.
export function identityFromText(text: string): Identity {
  return { mode: text.trim() ? 'custom' : 'default', text }
}

export const defaults: Prompts = {
  framework: identityFromText(''),
  assistant: identityFromText(''),
  additional: '',
}

export function textError(text: string) {
  if (text.length > maxPromptLength) return `每段提示词最多 ${maxPromptLength} 个字符`
  if (text.includes('\0')) return '请移除无效字符'
  if (text.includes('{{{') || /\{\{|\}\}/.test(text.replace(/\{\{(?:model|provider)\}\}/g, ' '))) {
    return '变量仅支持 {{model}} 和 {{provider}}'
  }
  return ''
}

export function normalize(input: Prompts): Prompts {
  const identity = ({ mode, text }: Identity): Identity => {
    if (!['default', 'custom'].includes(mode) || typeof text !== 'string' || textError(text)) {
      throw Error('Invalid identity')
    }
    return identityFromText(text.trim())
  }
  if (typeof input?.additional !== 'string' || textError(input.additional)) throw Error('Invalid supplement')
  return { framework: identity(input.framework), assistant: identity(input.assistant), additional: input.additional.trim() }
}
