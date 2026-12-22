import type { Context } from '@deepseek-ai/cordis'
import { AuthError } from '../../contracts/identity.js'
import { HttpError } from '../http/request.js'
import { TOKEN, USERNAME } from '../repositories/records.js'

interface Recorder {
  record(event: object): void | Promise<void>
}
interface AuditContext {
  req?: object
  actorName?: string
  targetName?: string
  targetId?: string
  status?: number
  reason?: string
  authorizationVersion?: number
}

// Never treat an attempted username as an authenticated identity. Drop
// malformed names, credentials accidentally pasted here and session tokens.
export function attemptedAccount(body: Record<string, unknown>): string | undefined {
  if (typeof body.username !== 'string') return
  const name = body.username.trim().toLowerCase()
  if (name === body.password || !USERNAME.test(name) || TOKEN.test(name)
    || /^(?:sk-|gh[pousr]_|github_pat_|akia|eyj)|^[a-f0-9]{32,}$/.test(name)) return
  return name
}

const reasons = new Set([
  'INVALID_USERNAME', 'INVALID_DISPLAY_NAME', 'WEAK_PASSWORD', 'USERNAME_TAKEN', 'REGISTRATION_LIMIT',
  'INVALID_CREDENTIALS', 'APPROVAL_PENDING', 'APPROVAL_REJECTED', 'UNAUTHENTICATED', 'FORBIDDEN',
  'INVALID_REQUEST', 'INVALID_CLAIM_CODE', 'REGISTRATION_DISABLED', 'RATE_LIMITED', 'HOST_ALREADY_BOUND',
  'BODY_TOO_LARGE', 'JSON_REQUIRED', 'METHOD_NOT_ALLOWED', 'NOT_FOUND', 'AUTH_UNAVAILABLE',
])

export function recordAuthFailure(ctx: Context, action: string, error: unknown,
  actorId: string | undefined, context: AuditContext) {
  const known = error instanceof AuthError || error instanceof HttpError
  const status = known ? error.status : 503
  const reason = known && reasons.has(error.code) ? error.code : status >= 500 ? 'AUTH_UNAVAILABLE' : 'INVALID_REQUEST'
  return recordAuth(ctx, action, [401,403,429].includes(status) ? 'deny' : 'failure',
    actorId, { ...context, status, reason })
}

export function recordAuth(
  ctx: Context, action: string, outcome: 'success' | 'failure' | 'deny',
  actorId = 'anonymous', context: AuditContext = {},
): void | Promise<void> {
  try {
    const recorder = ctx.get('monitoring.events') as Recorder | undefined
    const { req, actorName, status, reason, authorizationVersion } = context
    const actorType = actorId === 'anonymous' || actorId === 'system' ? actorId : 'user'
    const self = actorType === 'user' && ['login', 'logout', 'password', 'claim'].includes(action)
    const targetId = context.targetId ?? (self ? actorId : undefined)
    const targetName = context.targetName ?? (self ? actorName : undefined)
    const pending = recorder?.record({
      action: 'auth.' + action, actorId, actorType, actorName, outcome, req, status, source: req ? 'Web' : 'Server',
      targetType: action === 'account.reset-credential' ? 'configuration' : 'account', targetName, targetId,
      details: { reason, authorizationVersion },
      requestData: { operation: action, targetId },
      responseData: { ok: outcome === 'success', status, reason, authorizationVersion },
    })
    return pending?.catch(() => { ctx.logger.warn('Authentication audit unavailable') })
  } catch {
    ctx.logger.warn('Authentication audit unavailable')
  }
}
