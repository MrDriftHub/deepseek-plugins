import type { Context } from '@deepseek-ai/cordis'
import type { SessionPromptRequest } from '@deepseek-ai/dsh-api-session-controller'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { recordWorkspace, workspaceFailure } from '../account/audit.js'

const denialReasons = new Set([
  'account-attachment-scope-unavailable', 'account-execution-unavailable', 'account-required',
  'ordinary-session-unavailable', 'scheduled-session-already-stored', 'session-agent-replaced',
  'session-agent-scope-unverified', 'session-create-expired', 'session-not-owned', 'session-not-owned-by-workspace',
  'session-preset-unavailable', 'session-restore-expired', 'session-storage-identity-mismatch',
  'workspace-directory-unavailable', 'workspace-required',
])
const failureCodes = new Set([
  'gateway/internal', 'gateway/bad-request', 'remote-access/denied', 'session/agent-busy',
  'session/attachment-invalid', 'session/invalid-time-zone', 'session/not-found', 'session/title-invalid',
])

export interface SessionObservation {
  mode?: 'ordinary' | 'workspace'
  workspaceId?: string
  committedId?: string
  reused?: boolean
  message?: string
  delivery?: SessionPromptRequest['mode']
  attachmentCount?: number
  accepted?: true
  promptId?: string
  operation?: 'first-prompt' | 'prompt' | 'retry' | 'confirmed'
}

/** Read only the live projection and queue, never replay or query the session log for auditing. */
export function noEarlierPrompt(ctx: Context, agent: Agent): boolean {
  try {
    const projection = ctx.sessionProjections.snapshot(agent.session, ['sessionListMetadata'])
    return projection.values.sessionListMetadata?.lastPromptAt === null
      && !agent.inbox.nextTurn.some(message => message.source.kind === 'user')
      && !agent.inbox.nextStep.some(message => message.source.kind === 'user')
  } catch { return false }
}

// Extract explicit user text only after observing a fresh enqueue and confirming its receipt.
// Replayed requests may contain unrelated text, even when their IDs match an earlier message.
export function confirmedInput(state: SessionObservation, kind: 'user' | 'retry' | undefined, first: boolean,
  content: SessionPromptRequest['content'], promptId: string, delivery: SessionPromptRequest['mode'], accepted: true): void {
  state.delivery = delivery
  state.accepted = accepted
  state.attachmentCount = content.filter(part => part.type !== 'text').length
  state.promptId = promptId
  state.operation = kind === 'user' ? (first ? 'first-prompt' : 'prompt')
    : kind === 'retry' ? 'retry' : 'confirmed'
  if (kind === 'user') state.message = content.filter(part => part.type === 'text').map(part => part.text).join('')
}

export async function observeSession<T>(
  ctx: Context, action: 'session.create' | 'session.rename' | 'session.prompt',
  actorId: string | undefined, requestedId: string | undefined,
  run: (observation: SessionObservation) => Promise<T>, trigger: 'rpc' | 'schedule' = 'rpc',
): Promise<T> {
  const state: SessionObservation = {}
  let outcome: 'success' | 'deny' | 'failure' = 'success'
  let reason: string | undefined
  try { return await run(state) }
  catch (error) {
    outcome = workspaceFailure(error)
    if (error instanceof RemoteError) {
      const detail = error.code === 'remote-access/denied' ? error.details?.reason : undefined
      reason = typeof detail === 'string' && denialReasons.has(detail) ? detail
        : failureCodes.has(error.code) ? error.code : undefined
    }
    throw error
  } finally {
    // An RPC may reuse a blank even when the caller did not supply its ID.
    const reuse = action === 'session.create' && trigger === 'rpc' && (requestedId !== undefined || state.reused === true)
    const { committedId, workspaceId, mode } = state
    const fallback = reuse && !state.reused && committedId !== undefined && committedId !== requestedId
    recordWorkspace(ctx, {
      action: reuse && !fallback ? 'session.reuse' : action,
      actorId, source: trigger === 'schedule' ? 'Server' : 'RPC', outcome, targetId: committedId ?? requestedId,
      requestData: action === 'session.prompt' && outcome === 'success' && state.message !== undefined
        ? { message: state.message, mode: state.delivery, attachmentCount: state.attachmentCount } : undefined,
      responseData: outcome === 'success' && state.accepted ? { accepted: state.accepted } : undefined,
      details: {
        trigger, mode, workspaceId, promptId: state.promptId, resource: reuse ? requestedId : undefined,
        operation: fallback ? 'fallback-create' : state.operation,
        reason: committedId && outcome !== 'success' ? 'committed-before-response' : reason,
      },
    })
  }
}
