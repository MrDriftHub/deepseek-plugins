import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { CentralSessionDirectory } from './central-session-state.js'
import { workspaceSessionOrderKey } from '../workspace/central-workspace-controller.js'
import { readSession } from './session-recovery.js'
import { projectionRetirementKey, type ProjectionRetirement } from './session-projection-retirement.js'

import type { CentralSessionPurgeV1 as ProviderPurge } from '../contracts/persistence.js'
import { recordWorkspace } from '../account/audit.js'

interface Ports {
  accountOf(peer: PeerScope): string | undefined
  accountForRequest(request: IncomingMessage): string | undefined
  quiesce(accountId: string, sessionId: SessionId): Promise<void>
}

type Outcome = 'deleted' | 'deleting' | 'NOT_FOUND' | 'ARCHIVE_REQUIRED' | 'ACTIVE' | 'DESCENDANTS' | 'UNAVAILABLE'

// Browser admission precedes creation of the durable receipt. After that, only
// the Host owns the work, including completion after disconnect or restart.
export function registerSessionDeletion(ctx: Context, directory: CentralSessionDirectory, ports: Ports, enabled: boolean): void {
  const lifetime = new AbortController()
  const provider = (): ProviderPurge | undefined => {
    const selected = ctx.get('sessionPersistence') as (Context['sessionPersistence'] & {
      readonly centralSessionPurge?: ProviderPurge
    }) | undefined
    const purge = selected?.centralSessionPurge
    return purge?.version === 1 && typeof purge.purge === 'function' ? purge : undefined
  }
  const order = () => ctx.get(workspaceSessionOrderKey) as {
    forget(accountId: string, id: SessionId): Promise<void>
  } | undefined
  const projection = () => ctx.get(projectionRetirementKey) as ProjectionRetirement | undefined
  const available = () => enabled && !lifetime.signal.aborted && provider() !== undefined
    && projection() !== undefined && order() !== undefined

  // The index row is a display hint. The request handler admits and authorizes every operation again.
  ctx.on('webserver/index-inject', (table, peer) => {
    if (ports.accountOf(peer) === undefined) return
    table.push({ kind: 'global', name: 'DSH_SESSION_DELETION_V1', value: { available: available() } })
  })
  if (!enabled) return

  const active = async (sessionId: SessionId) => (await ctx.waterfall(
    'workspace/session-activity', { sessionId }, () => Promise.resolve([]),
  )).length > 0

  async function clean(accountId: string, id: SessionId): Promise<Outcome> {
    const persistence = provider()
    const workspace = order()
    const checkpoint = projection()
    if (!available() || !persistence || !workspace || !checkpoint) return 'deleting'
    try {
      await ports.quiesce(accountId, id)
      if (await active(id)) return 'deleting'
      lifetime.signal.throwIfAborted()
      try {
        await persistence.purge(id, lifetime.signal)
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'SESSION_PURGE_DESCENDANTS') {
          // Provider contract guarantees that the conflict precedes any write.
          await directory.restoreDeletion(accountId, id)
          return 'DESCENDANTS'
        }
        return 'deleting'
      }
      // Any in-flight stock cache put already queued is ordered before delete.
      // The cache owner rejects late writes for this durable retirement mark.
      await checkpoint.forget(id)
      await directory.forgetShutdownQueue(id)
      await workspace.forget(accountId, id)
      await ctx.workspaceRegistry.unpinSession(id)
      await ctx.workspaceRegistry.unarchiveSession(id)
      await directory.finishDeletion(accountId, id)
      return 'deleted'
    } catch {
      return 'deleting'
    }
  }

  function request(accountId: string, id: SessionId, allowed: () => boolean): Promise<Outcome> {
    return directory.withLifecycle(id, async () => {
      if (!allowed()) return 'NOT_FOUND'
      const receipt = directory.deletionOf(accountId, id)
      if (receipt?.deletion === 'deleted') return 'deleted'
      if (!available()) return 'UNAVAILABLE'
      if (receipt?.deletion === 'deleting') return clean(accountId, id)
      const owner = directory.record(accountId, id)
      if (!owner) return 'NOT_FOUND'
      if (!ctx.workspaceRegistry.archivedSessionIds.includes(id)) return 'ARCHIVE_REQUIRED'
      if (await active(id)) return 'ACTIVE'
      const stored = await ctx.sessionPersistence.stat(id, { signal: lifetime.signal })
      if (stored?.header.id !== id || stored.header.cwd !== owner.cwd || stored.header.origin !== undefined) {
        return 'UNAVAILABLE'
      }
      // The provider repeats this check under its lineage lock at commit.
      const sessions = await ctx.sessionPersistence.list({ signal: lifetime.signal })
      if (sessions.some(item => item.header.parentSession === id)) return 'DESCENDANTS'
      if (await active(id)) return 'ACTIVE'
      if (!await directory.beginDeletion(accountId, id, () => allowed() && available())) return 'NOT_FOUND'
      return clean(accountId, id)
    })
  }

  let sweep: Promise<void> | undefined
  function resume(): void {
    if (sweep || !available()) return
    sweep = (async () => {
      for (const [accountId, id] of directory.pendingDeletions()) {
        if (lifetime.signal.aborted) break
        await directory.withLifecycle(id, async () => {
          if (directory.deletionOf(accountId, id)?.deletion !== 'deleting') return
          const result = await clean(accountId, SessionId(id))
          if (result !== 'deleting') recordWorkspace(ctx, {
            action: 'session.delete', actorId: accountId, targetId: id, source: 'Server',
            operation: 'resume', code: result, outcome: result === 'deleted' ? 'success' : 'failure',
          })
        }).catch(() => {})
      }
    })().finally(() => { sweep = undefined })
  }
  ctx.effect(() => {
    const timer = setInterval(resume, 5000)
    timer.unref()
    resume()
    return async () => {
      clearInterval(timer)
      lifetime.abort()
      await sweep
    }
  }, 'account session deletion recovery')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/session-deletion/v1',
    async handler(incoming, response) {
      if (incoming.method !== 'GET' && incoming.method !== 'POST') return fail(response, 405, 'METHOD')
      const reject = (status: number, code: string, actorId?: string) => {
        if (incoming.method === 'POST') recordWorkspace(ctx, {
          action: 'session.delete', req: incoming, actorId: actorId ?? 'anonymous',
          outcome: code === 'AUTH' ? 'deny' : 'failure', status, code,
        })
        return fail(response, status, code)
      }
      const admitted = ctx.connection.admit(incoming)
      if ('rejection' in admitted) return reject(admitted.rejection, 'AUTH')
      const { peer } = admitted
      const accountId = ports.accountOf(peer)
      if (accountId === undefined) return reject(401, 'AUTH')
      try {
        if (ports.accountForRequest(incoming) !== accountId) return reject(403, 'AUTH', accountId)
      } catch {
        return reject(403, 'AUTH', accountId)
      }
      const canDelete = () => {
        const access = ctx.get('access.authorize') as { can(peer: unknown, key: string): boolean } | undefined
        return access?.can(peer, 'archive.view') === true && access.can(peer, 'archive.view.archived') === true
      }
      if (!canDelete()) return reject(403, 'AUTH', accountId)
      if (incoming.method === 'GET') return reply(response, 200, { available: available() })
      const id = await readSession(incoming).catch(() => undefined)
      if (id === undefined) {
        response.setHeader('Connection', 'close')
        return reject(400, 'INVALID', accountId)
      }
      const authorized = () => canDelete() && !response.destroyed && ports.accountOf(peer) === accountId
      let outcome: Outcome
      try { outcome = await request(accountId, id, authorized) }
      catch { outcome = 'UNAVAILABLE' }
      // Accepted work belongs to the Host, even if the browser has since disconnected.
      const status = outcome === 'deleted' ? 200 : outcome === 'deleting' ? 202
        : outcome === 'NOT_FOUND' ? 404 : outcome === 'UNAVAILABLE' ? 503 : 409
      recordWorkspace(ctx, {
        action: 'session.delete', req: incoming, actorId: accountId, targetId: id,
        outcome: status < 300 ? 'success' : status === 404 ? 'deny' : 'failure', status, code: outcome,
      })
      if (!authorized()) return fail(response, 403, 'AUTH')
      if (status < 300) return reply(response, status, { status: outcome })
      return fail(response, status, outcome)
    },
  }), 'account session deletion route')
}

function fail(response: ServerResponse, status: number, code: string): void {
  reply(response, status, { error: { code: `SESSION_DELETE_${code}` } })
}

function reply(response: ServerResponse, status: number, body: object): void {
  if (response.destroyed || response.writableEnded) return
  response.writeHead(status, { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(body))
}
