import type { IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteFailure } from '@deepseek-ai/dsh-typert-protocol'
import { recordWorkspace } from '../account/audit.js'
import type { AttachmentScope } from './attachment-scope.js'

// FileUploads converts AttachmentError to a protocol error and drops its cause.
// Each authorized HTTP upload has its own scope, even within the same session.
const failures = new WeakMap<AttachmentScope, { operation: string; error: unknown }>()

export function captureUploadFailure(scope: AttachmentScope, operation: string, error: unknown): void {
  failures.set(scope, { operation, error })
}

export function reportUploadFailure(ctx: Context, req: IncomingMessage, scope: AttachmentScope, error: unknown,
  remote: RemoteFailure | undefined): void {
  const stored = failures.get(scope)
  failures.delete(scope)
  const reason = remote?.code === 'session/attachment-invalid' ? remote.details.reason : remote?.code
  const validation = remote?.code === 'session/not-found' ||
    (!stored && remote?.code === 'session/attachment-invalid' && typeof reason === 'string' && !reason.startsWith('ATTACHMENT_'))
  const cause = stored ? stored.error : error
  const code = cause instanceof Error && 'code' in cause && typeof cause.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(cause.code)
    ? cause.code : reason
  recordWorkspace(ctx, {
    action: 'session.attachment.upload', req, source: 'Web', outcome: 'failure', status: 200,
    actorId: scope.accountId, targetId: scope.sessionId, code, validation,
    details: { operation: stored?.operation ?? 'fileUploads', reason },
    error: !validation && cause instanceof Error
      ? { name: cause.name, message: cause.message, stack: cause.stack, code } : undefined,
  })
}
