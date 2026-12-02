/**
 * 人工维护的提示词片段。
 *
 * 插件内置的数据库工作流规则覆盖通用场景，但业务口径（哪个视图对应哪个业务、
 * 字段的中文说法）和回答风格只能由使用方自己定。这里把这两类内容做成可编辑项，
 * 拼接在系统提示的数据库小节末尾，并声明优先级高于自动推断。
 * @module dsh-db/prompt
 */

/** 面板里可编辑的两段文本。 */
export interface PromptSettings {
  /** 业务口径：一行一条，`物理名 = 业务名` 或自由说明。 */
  glossary: string
  /** 回答要求：口径、单位、舍入、语气等。 */
  rules: string
}

/** 单段文本上限，避免把上下文吃满。 */
export const PROMPT_TEXT_LIMIT = 4000

export const EMPTY_PROMPT: PromptSettings = { glossary: '', rules: '' }

/**
 * 归一化外部输入：只留字符串、去首尾空白、截断超长内容。
 * @param value - 任意输入（配置文件、HTTP 请求体）。
 * @returns 可直接落盘与拼接的设置。
 */
export function normalizePromptSettings(value: unknown): PromptSettings {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const text = (input: unknown): string => (typeof input === 'string' ? input.replace(/\r\n/g, '\n').trim().slice(0, PROMPT_TEXT_LIMIT) : '')
  return { glossary: text(source.glossary), rules: text(source.rules) }
}

/** 把一段自由文本拆成非空行。 */
function lines(text: string): string[] {
  return text.split('\n').map(line => line.trim()).filter(line => line !== '')
}

/**
 * 生成要追加到系统提示的段落。
 * @param settings - 人工维护的设置。
 * @returns 若干行 markdown；两段都为空时返回空数组。
 */
export function promptLines(settings: PromptSettings): string[] {
  const glossary = lines(settings.glossary)
  const rules = lines(settings.rules)
  const out: string[] = []

  if (glossary.length > 0) {
    out.push('### 业务口径（使用方维护，优先于上面的自动推断）')
    // 已经带列表符号的行不再重复加
    out.push(...glossary.map(line => (/^[-*·]\s/.test(line) ? line : `- ${line}`)))
  }

  if (rules.length > 0) {
    out.push('### 回答要求（使用方维护）')
    out.push(...rules.map(line => (/^[-*·]\s/.test(line) ? line : `- ${line}`)))
  }

  return out
}

/** 是否为空（用于面板显示"未配置"）。 */
export function isEmptyPrompt(settings: PromptSettings): boolean {
  return settings.glossary.trim() === '' && settings.rules.trim() === ''
}
