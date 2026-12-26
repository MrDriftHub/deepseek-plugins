import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { approvalFeedEndpoint, approvalFeedService, type ApprovalSnapshot, type ApprovalView } from './approval-feed.js'
import { sessionOwnershipKey, sessionOwnershipChanged, type SessionOwnership } from '../session/central-session-state.js'

interface Authority {
  identityOf(peer: PeerScope): { user: { id: string }; authorization: { capabilities: readonly string[] } } | undefined
  authorizeUser(account: string, capability: 'system.self.access'): unknown
  resolveManagementRequest(request: IncomingMessage): { user: { id: string } } | undefined
}

type ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'
interface ApprovalEvent extends Omit<ApprovalView, 'id' | 'sessionId'> {
  readonly agent: Agent
  readonly signal?: AbortSignal
}
interface ApprovalEvents {
  on(event: 'approval/request', listener: (request: ApprovalEvent, next: () => Promise<ApprovalOutcome>) => Promise<ApprovalOutcome>,
    options: { prepend: true }): () => void
  on(event: 'user-auth/account-changed', listener: (change: { userId: string }) => void): () => void
}

interface PendingApproval {
  readonly account: string
  readonly view: ApprovalView
  readonly delegation?: { readonly agent: Agent; readonly root: Agent }
  finish(outcome: ApprovalOutcome): void
}

const unavailable = () => ({
  ok: false, error: { code: 'platform-approval/unavailable', message: 'This approval is unavailable', details: {} },
})

async function argumentsOf(request: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk)
    length += bytes.length
    if (length > 4096) return undefined
    chunks.push(bytes)
  }
  const input: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return input !== null && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined
}

function reply(response: ServerResponse, status: number, result?: unknown): void {
  if (response.destroyed || response.writableEnded) return
  response.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify({ result }))
}

function waitForChange(listeners: Set<() => void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise(resolve => {
    const timeout = setTimeout(finish, 20_000)
    function finish() {
      clearTimeout(timeout)
      listeners.delete(finish)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    signal.addEventListener('abort', finish, { once: true })
    listeners.add(finish)
  })
}

class AccountApprovalFeed extends TypertRemoteService {
  constructor(ctx: Context, private readonly observe: (peer: PeerScope | undefined, signal: AbortSignal) => AsyncIterable<ApprovalSnapshot>) {
    super(ctx, approvalFeedService)
  }

  @Remote({ mode: 'stream' })
  watch(signal: AbortSignal): AsyncIterable<ApprovalSnapshot> {
    return this.observe(this.ctx.invocation?.peer, signal)
  }
}

export const name = 'account-approvals'
export const inject = ['webServer', 'connection', 'approval', 'userAuth', 'userExecution', sessionOwnershipKey]

/** Keep account-owned one-shot decisions separate from the stock owner-only event transport. */
export function apply(ctx: Context): void {
  const authority = ctx.get('userAuth') as Authority
  const execution = ctx.userExecution
  const ownership = ctx.get(sessionOwnershipKey) as SessionOwnership
  const lifetime = new AbortController()
  const pending = new Map<string, PendingApproval>()
  const watchers = new Map<string, Set<() => void>>()

  const wake = (account: string) => { for (const listener of watchers.get(account) ?? []) listener() }
  const active = ({ account, view, delegation }: PendingApproval) => !lifetime.signal.aborted
    && ownership.ownsSession(account, view.sessionId)
    && authority.authorizeUser(account, 'system.self.access') !== undefined
    && (delegation === undefined || execution.delegationRoot(delegation.agent) === delegation.root)
  const caller = (peer?: PeerScope) => {
    if (peer === undefined || String(peer.principal.kind) !== 'dshAccount' || peer.signal.aborted || lifetime.signal.aborted) return undefined
    const identity = authority.identityOf(peer)
    return identity?.authorization.capabilities.includes('system.self.access') ? identity.user.id : undefined
  }
  const snapshot = (account: string) => {
    const requests = [...pending.values()].filter(record => record.account === account && active(record)).map(record => record.view)
    return { revision: requests.map(({ id }) => id).join(','), requests }
  }

  async function changed(account: string, signal: AbortSignal): Promise<void> {
    const listeners = watchers.get(account) ?? new Set<() => void>()
    watchers.set(account, listeners)
    try { await waitForChange(listeners, signal) }
    finally { if (listeners.size === 0 && watchers.get(account) === listeners) watchers.delete(account) }
  }

  new AccountApprovalFeed(ctx, async function* (peer, signal) {
    const account = caller(peer)
    if (peer === undefined || account === undefined) {
      throw new RemoteError('remote-access/denied', 'A current account session is required', {
        action: approvalFeedEndpoint, reason: 'account-required',
      })
    }
    const watch = AbortSignal.any([signal, peer.signal, lifetime.signal])
    let revision: string | undefined
    while (!watch.aborted && caller(peer) === account) {
      const current = snapshot(account)
      if (current.revision !== revision) {
        revision = current.revision
        yield current
      } else await changed(account, watch)
    }
  })

  const approvals = ctx as unknown as ApprovalEvents
  approvals.on('approval/request', async (request, next) => {
    // The child keeps the one-shot decision. The browser renders it in the owned root session.
    const root = execution.delegationRoot(request.agent)
    const sessionId = root?.id ?? request.agent.id
    const account = ownership.accountOfSession(sessionId)
    if (account === undefined) return next()
    if (authority.authorizeUser(account, 'system.self.access') === undefined) return 'unavailable'
    const signal = request.signal === undefined ? lifetime.signal : AbortSignal.any([request.signal, lifetime.signal])
    if (signal.aborted) return 'cancelled'

    const id = randomUUID()
    const { toolName, callId, reason, displayReason } = request
    return new Promise<ApprovalOutcome>(resolve => {
      const abort = () => finish('cancelled')
      const finish = (outcome: ApprovalOutcome) => {
        if (!pending.delete(id)) return
        signal.removeEventListener('abort', abort)
        resolve(outcome)
        wake(account)
      }
      pending.set(id, {
        account, view: { id, sessionId, toolName, callId, reason, displayReason }, finish,
        ...(root === undefined ? {} : { delegation: { agent: request.agent, root } }),
      })
      signal.addEventListener('abort', abort, { once: true })
      wake(account)
    })
  }, { prepend: true })

  ctx.on(sessionOwnershipChanged, () => {
    for (const record of pending.values()) if (!active(record)) record.finish('cancelled')
  })
  ctx.on('agent/disposed', ({ agent }) => {
    for (const record of pending.values()) {
      if (record.delegation?.agent === agent || record.delegation?.root === agent) record.finish('cancelled')
    }
  })
  approvals.on('user-auth/account-changed', ({ userId }) => {
    for (const record of pending.values()) if (record.account === userId && !active(record)) record.finish('cancelled')
    wake(userId)
  })
  ctx.effect(() => () => { lifetime.abort() }, 'account approvals: release pending requests')

  const path = '/session-approvals/v1'
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path,
    async handler(request, response) {
      if (request.method !== 'POST') return reply(response, 405)
      const endpoint = request.url
      if (endpoint !== `${path}/answer` && endpoint !== `${path}/watch`) return reply(response, 404)
      const admission = ctx.connection.admit(request)
      if ('rejection' in admission) return reply(response, admission.rejection)
      const peer = admission.peer
      const account = caller(peer)
      if (account === undefined) return reply(response, 401)
      try { if (authority.resolveManagementRequest(request)?.user.id !== account) return reply(response, 403) }
      catch { return reply(response, 403) }
      const args = await argumentsOf(request).catch(() => undefined)
      if (args === undefined) { response.setHeader('connection', 'close'); return reply(response, 400) }
      if (caller(peer) !== account || response.destroyed) return reply(response, 403)

      if (endpoint === `${path}/answer`) {
        const { id, sessionId, decision } = args
        if (typeof id !== 'string' || typeof sessionId !== 'string' || (decision !== 'allowed-once' && decision !== 'rejected')) return reply(response, 400)
        const record = pending.get(id)
        if (record?.account !== account || record.view.sessionId !== sessionId || !active(record)) return reply(response, 404, unavailable())
        record.finish(decision)
        return reply(response, 200, { ok: true, value: {} })
      }

      const before = snapshot(account)
      if (args.revision === before.revision) {
        const disconnect = new AbortController()
        const abort = () => disconnect.abort()
        response.once('close', abort)
        try { await changed(account, AbortSignal.any([disconnect.signal, peer.signal, lifetime.signal])) }
        finally { response.off('close', abort) }
      }
      if (caller(peer) !== account) return reply(response, 403)
      reply(response, 200, { ok: true, value: snapshot(account) })
    },
  }), 'account approvals: authenticated state and one-shot decisions')
}
