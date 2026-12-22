import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'

export interface MemoryAudit {
  operation: string
  operationId?: string
  attempt?: number
  automaticRetry?: boolean
  cancelled?: boolean
  actorId?: string
  actorType?: 'agent' | 'user' | 'system'
  targetId?: string
  req?: IncomingMessage
  res?: ServerResponse
  details?: { sessionId?: string; promptId?: string; turn?: number; trigger?: string; code?: string }
  requestData?: object
  responseData?: object
  beforeData?: object
  afterData?: object
}

// Only selected business fields reach this service. Never serialize a Session, replay, or provider error.
export function recordMemory(ctx: Context, audit: MemoryAudit, failed = false) {
  try {
    const { operation, ...event } = audit
    const settings = operation === 'settings'
    const sink = ctx.get('monitoring.events') as { record(input: object): void | Promise<void> } | undefined
    const pending = sink?.record({
      action: 'memory.' + operation,
      targetType: settings ? '记忆设置' : '记忆',
      operationId: event.operationId,
      actorId: event.actorId,
      actorType: event.actorType,
      targetId: event.targetId,
      req: event.req,
      res: event.res,
      details: event.details,
      attempt: event.attempt,
      automaticRetry: event.automaticRetry,
      cancelled: event.cancelled,
      // The service captures the final HTTP status and connection closure for Web requests.
      ...(!event.res && { source: 'Server', origin: 'background', outcome: failed ? 'failure' : 'success' }),
      code: event.details?.code,
      ...(failed && { error: { code: event.details?.code, message: '记忆处理失败' } }),
    })
    void pending?.catch(() => {})
  } catch {
    /* Memory and compaction remain available without the observer. */
  }
}

export function memoryFailure(ctx: Context, audit: MemoryAudit, error: unknown) {
  const code =
    error instanceof Error && ['AbortError', 'TimeoutError', 'SyntaxError', 'ZodError'].includes(error.name)
      ? error.name
      : 'MEMORY_OPERATION_FAILED'
  recordMemory(
    ctx,
    { ...audit, details: { ...audit.details, code }, responseData: { ...audit.responseData, ok: false, code } },
    true,
  )
}
