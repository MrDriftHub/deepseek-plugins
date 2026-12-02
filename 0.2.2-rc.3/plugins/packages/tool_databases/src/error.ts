import { HarnessError } from '@deepseek-ai/dsh-llm'

export const DB_ERROR_CODES = [
  'DB_NOT_FOUND',
  'DB_UNAVAILABLE',
  'DB_INVALID_ARGS',
  'DB_TIMEOUT',
  'DB_QUERY_FAILED',
] as const

export type DbErrorCode = typeof DB_ERROR_CODES[number]

/** 数据库工具主体的业务失败。 */
export class DbError extends HarnessError {
  override readonly code: DbErrorCode

  constructor(message: string, code: DbErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'DbError'
    this.code = code
  }
}
