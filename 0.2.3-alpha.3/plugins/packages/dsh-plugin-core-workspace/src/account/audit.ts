import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage } from 'node:http'

type Action = 'session.archive' | 'session.unarchive' | 'session.delete'
  | 'session.create' | 'session.reuse' | 'session.rename' | 'session.prompt' | 'session.attachment.upload' | 'session.attachment.prepare' | 'session.attachment.ssh' | 'session.model.firstChunk'
  | 'schedule.restore' | 'schedule.run' | 'schedule.create' | 'schedule.edit' | 'schedule.delete'

interface WorkspaceEvent {
  readonly action: Action
  readonly actorId?: string
  readonly targetId?: string
  readonly source?: 'RPC' | 'Tool' | 'Server' | 'Web'
  readonly req?: IncomingMessage
  readonly outcome: 'success' | 'deny' | 'failure'
  readonly operation?: string
  readonly origin?: 'background'
  readonly operationId?: string
  readonly attempt?: number
  readonly automaticRetry?: boolean
  readonly code?: string
  readonly validation?: boolean
  readonly error?: { readonly name: string; readonly message: string; readonly stack?: string; readonly code?: string }
  readonly status?: number
  readonly requestData?: { readonly message: string; readonly mode?: 'queue' | 'steer'; readonly attachmentCount?: number }
  readonly responseData?: { readonly accepted: true }
  readonly details?: {
    readonly durationMs?: number
    readonly count?: number
    readonly mode?: 'ordinary' | 'workspace'
    readonly workspaceId?: string
    readonly sessionId?: string
    readonly promptId?: string
    readonly resource?: string
    readonly trigger?: 'rpc' | 'schedule' | 'manual' | 'timed'
    readonly operation?: string
    readonly reason?: string
  }
}

export function workspaceFailure(error: unknown): 'deny' | 'failure' {
  return error && typeof error === 'object' && 'code' in error && error.code === 'remote-access/denied'
    ? 'deny' : 'failure'
}

// A denied request may supply arbitrary strings in place of resource IDs.
function identifier(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value) ? value : undefined
}

/** Never forward RPC payloads, schedules, raw errors or session objects. */
export function recordWorkspace(ctx: Context, event: WorkspaceEvent): void {
  try {
    const audit = ctx.get('monitoring.events') as { record(event: object): void | Promise<void> } | undefined
    const targetType = event.action.startsWith('session.') ? 'session' : 'schedule'
    const actorType = event.source === 'Server' ? 'system' : !event.actorId || event.actorId === 'anonymous'
      ? 'anonymous' : event.source === 'Tool' ? 'agent' : 'user'
    const targetId = identifier(event.targetId)
    const pending = audit?.record({
      ...event, targetType, targetId, actorType, actorId: actorType === 'system' ? 'system' : event.actorId ?? actorType,
      details: {
        ...event.details,
        sessionId: targetType === 'session' ? targetId : identifier(event.details?.sessionId),
        promptId: identifier(event.details?.promptId),
        workspaceId: identifier(event.details?.workspaceId),
        resource: identifier(event.details?.resource ?? (actorType === 'system' ? event.actorId : undefined)),
      },
    })
    void pending?.catch(() => {})
  } catch {
    // An unavailable observer must not affect a mutation or its caller.
  }
}
