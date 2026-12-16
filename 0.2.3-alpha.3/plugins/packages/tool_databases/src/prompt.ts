import type { ConnectionConfig } from './connections.js'

export interface PromptSettings {
  guide: string
  glossary: string
  rules: string
}

export interface ConnectionPrompt {
  businessDescription: string
  usageGuide: string
}

export const PROMPT_TEXT_LIMIT = 4000
export const DESCRIPTION_LIMIT = 300
export const EMPTY_PROMPT: PromptSettings = { guide: '', glossary: '', rules: '' }

export function normalizePromptText(input: unknown, limit = PROMPT_TEXT_LIMIT): string {
  return typeof input === 'string' ? input.replace(/\r\n?/g, '\n').trim().slice(0, limit) : ''
}

export function normalizePromptSettings(value: unknown, fallback = EMPTY_PROMPT): PromptSettings {
  const source = value && typeof value === 'object' ? (value as Partial<PromptSettings>) : {}
  return {
    guide: normalizePromptText(source.guide ?? fallback.guide),
    glossary: normalizePromptText(source.glossary ?? fallback.glossary),
    rules: normalizePromptText(source.rules ?? fallback.rules),
  }
}

export function promptLines(settings: PromptSettings): string[] {
  const out: string[] = []
  for (const [label, text] of [
    ['数据库使用指引', settings.guide],
    ['业务口径', settings.glossary],
    ['回答要求', settings.rules],
  ] as const) {
    if (text?.trim()) out.push('', '### ' + label, text.trim())
  }
  return out
}

export function isEmptyPrompt(settings: PromptSettings): boolean {
  return promptLines(settings).length === 0
}

/** 每次组装只读取已启用的连接。多行说明缩进到所属连接下，全局设置只追加一次。 */
export function databasePrompt(connections: readonly ConnectionConfig[], settings: PromptSettings): string {
  const lines: string[] = []
  for (const c of connections) {
    if (c.enabled === false) continue
    const target = `${c.host ?? 'localhost'}:${c.port ?? 5432}/${c.database ?? '?'}`
    const scope = c.tables?.length ? `已授权表/视图范围: ${c.tables.join(', ')}` : '允许访问所有未受限的表与视图'
    lines.push(`- 连接 ID: \`${c.id}\` (${target}) -> ${scope}`)
    for (const [label, text] of [['业务描述', c.businessDescription], ['使用指引', c.usageGuide]] as const) {
      if (text?.trim()) lines.push(`  - ${label}：${text.trim().replaceAll('\n', '\n    ')}`)
    }
  }
  return lines.length ? ['### 可用数据库连接 (dsh-db)', '', ...lines, ...promptLines(settings)].join('\n') : ''
}
