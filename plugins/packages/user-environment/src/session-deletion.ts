import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { CentralSessionDirectory } from './central-session-state.js'
import { workspaceSessionOrderKey } from './central-workspace-controller.js'
import { readSession } from './session-recovery.js'
import { projectionRetirementKey, type ProjectionRetirement } from './session-projection-retirement.js'

interface ProviderPurge {
  readonly version: 1
  purge(sessionId: SessionId, signal?: AbortSignal): Promise<void>
}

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
          if (directory.deletionOf(accountId, id)?.deletion === 'deleting') await clean(accountId, SessionId(id))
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
      const admitted = ctx.connection.admit(incoming)
      if ('rejection' in admitted) return fail(response, admitted.rejection, 'AUTH')
      const { peer } = admitted
      const accountId = ports.accountOf(peer)
      if (accountId === undefined) return fail(response, 401, 'AUTH')
      try {
        if (ports.accountForRequest(incoming) !== accountId) return fail(response, 403, 'AUTH')
      } catch {
        return fail(response, 403, 'AUTH')
      }
      if (incoming.method === 'GET') return reply(response, 200, { available: available() })
      const id = await readSession(incoming).catch(() => undefined)
      if (id === undefined) {
        response.setHeader('Connection', 'close')
        return fail(response, 400, 'INVALID')
      }
      const authorized = () => !response.destroyed && ports.accountOf(peer) === accountId
      let outcome: Outcome
      try { outcome = await request(accountId, id, authorized) }
      catch { outcome = 'UNAVAILABLE' }
      if (!authorized()) return fail(response, 403, 'AUTH')
      if (outcome === 'deleted' || outcome === 'deleting') {
        return reply(response, outcome === 'deleted' ? 200 : 202, { status: outcome })
      }
      return fail(response, outcome === 'NOT_FOUND' ? 404 : outcome === 'UNAVAILABLE' ? 503 : 409, outcome)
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
