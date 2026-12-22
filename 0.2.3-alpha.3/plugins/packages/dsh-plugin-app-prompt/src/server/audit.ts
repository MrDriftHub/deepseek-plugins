import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '../contracts/runtime.js'
import { HttpError } from './http/error.js'
import { EnhanceError } from './optimization/generate.js'

export interface PromptAudit {
  actorId?: string
  requestData?: object
  responseData?: object
  beforeData?: object
  afterData?: object
  details?: { changedFields: string[] }
}

// Project only the validated settings patch, never arbitrary submitted objects or assembled prompts.
export function committedSettings<T extends object>(audit: PromptAudit, keys: string[], before: T, after: T) {
  const project = (settings: T) => Object.fromEntries(keys.map(key =>
    [key === 'systemPrompt' ? 'rewriteInstruction' : key, settings[key as keyof T]]))
  audit.beforeData = project(before)
  audit.afterData = project(after)
  audit.requestData = { changes: audit.afterData }
  audit.responseData = { ok: true, committed: true }
  audit.details = { changedFields: keys.filter(key =>
    JSON.stringify(before[key as keyof T]) !== JSON.stringify(after[key as keyof T])) }
}

export function promptFailure(error: unknown) {
  if (error instanceof HttpError || error instanceof EnhanceError) return error.code
  if (error instanceof Error && error.name === 'TimeoutError') return 'timeout'
  if (error instanceof Error && error.name === 'AbortError') return 'aborted'
  return 'internal_error'
}

export function recordPrompt(ctx: Context, req: IncomingMessage, res: ServerResponse, section: string, audit: PromptAudit) {
  try {
    const recorder = ctx.get('monitoring.events') as { record(input: object): void | Promise<void> } | undefined
    const pending = recorder?.record({ req, res, action: 'prompt.' + section, targetType: '提示词', targetId: section, ...audit })
    void pending?.catch(() => {})
  } catch { /* An optional audit observer must never change the HTTP result. */ }
}
