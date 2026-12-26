import { recordMemory, type MemoryAudit } from '../audit.ts'
import { memoryPages } from '../pages.ts'
import { register } from '../tools/index.ts'
import { Storage } from './storage.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { COMPACTION_INSTRUCTION } from '../context/compaction/summarizer.ts'
import type { Settings } from '../settings.ts'
import { parseSettings } from '../validation.ts'
import { modelCatalog } from './catalog.ts'
import { openSettings } from './store.ts'

export const inject = ['webServer', 'llm', 'sessions', 'tokenMeter', 'memory.storage', 'memory.storage.state']

declare module '@deepseek-ai/cordis' {
  interface Context {
    memorySettings: { current(): Settings }
  }
}

const accessPath = '/plugins/memory/v1/access'
const settingsPath = '/plugins/memory/v1/settings'
const limit = 1024 * 1024

interface Authority {
  identityOf(peer: PeerScope):
    | {
        user: { id: string }
        session: { id: string }
        authorization: { role: string; capabilities: readonly string[] }
      }
    | undefined
}

function granted(ctx: Context, peer: PeerScope, key: string) {
  const access = ctx.get('access.authorize') as { can(peer: PeerScope, key: string): boolean } | undefined
  return access?.can(peer, key) === true
}

function allowed(ctx: Context, peer: PeerScope, req: IncomingMessage): boolean {
  if (peer.signal.aborted) return false
  const auth: Authority | undefined = ctx.get('userAuth')
  const principal: { kind: string; accountId?: string; sessionId?: string } = peer.principal
  if (auth === undefined) {
    // Only the official owner Peer on loopback can manage a standalone Web profile.
    const ip = req.socket.remoteAddress
    return principal.kind === 'owner' && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1')
  }
  if (principal.kind !== 'dshAccount') return false
  const identity = auth.identityOf(peer)
  return (
    identity !== undefined &&
    identity.user.id === principal.accountId &&
    identity.session.id === principal.sessionId &&
    identity.authorization.role === 'admin' &&
    granted(ctx, peer, 'memory.center') &&
    granted(ctx, peer, 'memory.center.settings') &&
    identity.authorization.capabilities.includes('system.self.access')
  )
}

class RequestError extends Error {
  constructor(readonly status: number) {
    super()
  }
}

function send(res: ServerResponse, status: number, body?: unknown) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, {
    'cache-control': 'private, no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  res.end(JSON.stringify(body))
}

async function readInput(req: IncomingMessage, signal: AbortSignal) {
  // The Host validates its deployment authority, including HTTPS reverse proxies.
  // Require an unambiguous browser proof of that same origin for every write.
  const { origin, host } = req.headers
  if (
    req.headersDistinct.origin?.length !== 1 ||
    !host ||
    !origin ||
    (origin !== 'https://' + host && origin !== 'http://' + host)
  )
    throw new RequestError(403)
  if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
    throw new RequestError(415)
  if (Number(req.headers['content-length']) > limit) throw new RequestError(413)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    signal.throwIfAborted()
    const bytes = Buffer.from(chunk)
    size += bytes.length
    if (size > limit) throw new RequestError(413)
    chunks.push(bytes)
  }
  let input: unknown
  try {
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new RequestError(400)
  }
  return input
}
function parseInput(input: unknown) {
  if (
    !input ||
    typeof input !== 'object' ||
    !('revision' in input) ||
    typeof input.revision !== 'string' ||
    !('settings' in input) ||
    Object.keys(input).length !== 2
  )
    throw new RequestError(400)
  return { revision: input.revision, settings: input.settings }
}

export async function apply(ctx: Context): Promise<void> {
  ctx.inject(['access.permissions'], (scope) => {
    const registry = scope.get('access.permissions') as { register(tree: object): () => void }
    scope.effect(() =>
      registry.register({
        id: 'memory',
        label: '记忆管理',
        children: [
          {
            id: 'center',
            label: '记忆管理',
            type: 'page',
            children: [...memoryPages.map((page) => ({ ...page, type: 'page' }))],
          },
        ],
      }),
    )
  })
  const lifetime = new AbortController()
  const storage = new Storage(ctx, lifetime.signal)
  const store = await openSettings({
    read: () => storage.request({ op: 'readSettings' }),
    async save(expected, next, authorize) {
      authorize()
      return storage.request<boolean>({ op: 'saveSettings', expected, next })
    },
  })
  ctx.effect(() => ctx.provide('memorySettings', Object.freeze({ current: () => store.read().settings })))

  register(ctx, storage, lifetime.signal)
  const handle: (...args: [...Parameters<WebRoute['handler']>, peer?: PeerScope]) => Promise<void> = async (req, res, peer) => {
    if (!peer) return send(res, 401)
    if (req.url === accessPath && req.method === 'GET')
      return send(res, 200, { allowed: allowed(ctx, peer, req) })
    if (req.url !== settingsPath || !['GET', 'PUT'].includes(req.method ?? '')) return send(res, 405)
    const disconnect = new AbortController()
    const close = () => disconnect.abort()
    res.once('close', close)
    const signal = AbortSignal.any([
      lifetime.signal,
      peer.signal,
      disconnect.signal,
      AbortSignal.timeout(30_000),
    ])
    const authorize = () => {
      if (!allowed(ctx, peer, req)) throw new RequestError(403)
      signal.throwIfAborted()
    }
    const audit: MemoryAudit | undefined =
      req.method === 'PUT'
        ? { req, res, operation: 'settings', requestData: { operation: 'settings' } }
        : undefined
    try {
      authorize()
      const input = req.method === 'PUT' ? parseInput(await readInput(req, signal)) : undefined
      if (input && input.revision !== store.read().revision) throw new RequestError(409)
      const models = await modelCatalog(ctx.llm, signal)
      authorize()
      if (input) {
        if (input.revision !== store.read().revision) throw new RequestError(409)
        let settings
        try {
          settings = parseSettings(input.settings, models, store.read().settings)
        } catch {
          throw new RequestError(400)
        }
        const previous = store.read()
        if (audit) audit.requestData = { revision: input.revision, settings }
        if (!(await store.save(input.revision, settings, authorize))) throw new RequestError(409)
        if (audit) {
          audit.beforeData = previous.settings
          audit.afterData = settings
          audit.responseData = { ok: true, revision: store.read().revision }
        }
        authorize()
      }
      send(res, 200, { ...store.read(), models, defaultPrompt: COMPACTION_INSTRUCTION })
    } catch (error) {
      if (!req.complete && !res.headersSent) res.setHeader('Connection', 'close')
      const status = error instanceof RequestError ? error.status : 503
      if (audit) audit.responseData = { ...audit.responseData, ok: false, status }
      send(res, status)
    } finally {
      if (audit) recordMemory(ctx, audit)
      res.off('close', close)
    }
  }
  ctx.effect(function* () {
    yield () => lifetime.abort()
    yield ctx.webServer.register({ kind: 'exact', path: accessPath, handler: handle })
    yield ctx.webServer.register({ kind: 'exact', path: settingsPath, handler: handle })
  })
}
