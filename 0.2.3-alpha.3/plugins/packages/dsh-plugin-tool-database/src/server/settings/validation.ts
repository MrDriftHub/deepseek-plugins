import { normalizePromptText, PROMPT_TEXT_LIMIT } from '../../shared/prompt.js'

export class InputError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export function objectBody(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new InputError('请求必须是 JSON 对象')
  return value as Record<string, unknown>
}

export function validateText(value: unknown, limit = PROMPT_TEXT_LIMIT): string {
  if (typeof value !== 'string' || value.includes('\0') || value.length > limit) {
    throw new InputError(`提示词必须为不超过 ${limit} 字的文本`)
  }
  return normalizePromptText(value, limit)
}
