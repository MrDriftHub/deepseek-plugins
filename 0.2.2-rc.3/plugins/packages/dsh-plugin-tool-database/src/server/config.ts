import Schema from '@deepseek-ai/schemastery'
import { DEFAULT_MAX_OUTPUT_BYTES } from './query/execute.js'

export interface Config {
  maxRows: number
  queryTimeoutMs: number
  allowWrite: boolean
  /** allowWrite 打开时是否仍允许 DDL / COPY / DO / CALL / GRANT 等高危写语句。 */
  allowDangerousWrite: boolean
  /** 单次查询文本输出的字节上限（含单单元格截断标记）。 */
  maxOutputBytes: number
  /** 业务口径（初始值；面板保存后以已提交的设置为准）。 */
  promptGlossary: string
  /** 回答要求（初始值）。 */
  promptRules: string
}
export const Config: Schema<Config> = Schema.object({
  maxRows: Schema.number().min(1).max(10000).default(100),
  queryTimeoutMs: Schema.number().min(1000).max(300000).default(30000),
  allowWrite: Schema.boolean().default(false),
  allowDangerousWrite: Schema.boolean().default(false),
  maxOutputBytes: Schema.number().min(1024).max(16 * 1024 * 1024).default(DEFAULT_MAX_OUTPUT_BYTES),
  promptGlossary: Schema.string().default(''),
  promptRules: Schema.string().default(''),
})
