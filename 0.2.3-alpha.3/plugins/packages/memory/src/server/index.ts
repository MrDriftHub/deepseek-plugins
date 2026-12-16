import { MemoryRuntime } from '../longterm/runtime.ts'
import { act, command } from '../longterm/actions.ts'
import { Rejected } from '../longterm/database.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { COMPACTION_INSTRUCTION } from '../compaction/summarizer.ts'
import type { Settings } from '../settings.ts'
import { parseSettings } from '../validation.ts'
import { modelCatalog } from './catalog.ts'
import { openSettings } from './store.ts'

export const inject = ['webServer', 'llm']

declare module '@deepseek-ai/cordis' {
  interface Context {
    memorySettings: { current(): Settings }
  }
}

const accessPath = '/plugins/memory/v1/access'
const settingsPath = '/plugins/memory/v1/settings'
const centerPath = '/plugins/memory/v1/center'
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
    ['system.self.access', 'platform.settings.read', 'platform.settings.write'].every((capability) =>
      identity.authorization.capabilities.includes(capability),
    )
  )
}

function account(ctx: Context, peer: PeerScope, req: IncomingMessage) {
  if (peer.signal.aborted) return
  const auth: Authority | undefined = ctx.get('userAuth')
  if (!auth) return allowed(ctx, peer, req) ? 'standalone' : undefined
  const principal: { kind: string; accountId?: string; sessionId?: string } = peer.principal
  if (principal.kind !== 'dshAccount') return
  const identity = auth.identityOf(peer)
  if (
    identity &&
    identity.user.id === principal.accountId &&
    identity.session.id === principal.sessionId &&
    identity.authorization.capabilities.includes('system.self.access')
  )
    return identity.user.id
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
  const store = await openSettings()
  const lifetime = new AbortController()
  const runtime = new MemoryRuntime(ctx, lifetime.signal)
  runtime.bind()
  ctx.effect(() => ctx.provide('memorySettings', Object.freeze({ current: () => store.read().settings })))

  const center: WebRoute['handler'] = async (req, res, peer) => {
    if (!peer) return send(res, 401)
    if (req.method === 'GET' && req.url === centerPath)
      return send(res, 200, { center: !!account(ctx, peer, req) })
    if (req.method !== 'POST' || req.url !== centerPath) return send(res, 405)
    const signal = AbortSignal.any([lifetime.signal, peer.signal, AbortSignal.timeout(30000)])
    try {
      const owner = account(ctx, peer, req),
        admin = allowed(ctx, peer, req)
      if (!owner) return send(res, 403)
      const guard = () => {
        signal.throwIfAborted()
        if (account(ctx, peer, req) !== owner || admin !== allowed(ctx, peer, req)) throw new RequestError(403)
      }
      const parsed = command.safeParse(await readInput(req, signal))
      if (!parsed.success) return send(res, 400, { message: '请检查参数范围，记忆中不能包含密码、密钥或令牌。' })
      const result = await act(runtime, owner, admin, parsed.data, guard, signal)
      guard()
      send(res, 200, result)
    } catch (e) {
      if (e instanceof Rejected) return send(res, e.status, { message: e.message })
      send(res, e instanceof RequestError ? e.status : 503)
    }
  }
  const handle: WebRoute['handler'] = async (req, res, peer) => {
    if (!peer) return send(res, 401)
    if (req.url === accessPath && req.method === 'GET') return send(res, 200, { allowed: allowed(ctx, peer, req) })
    if (req.url !== settingsPath || !['GET', 'PUT'].includes(req.method ?? '')) return send(res, 405)
    const disconnect = new AbortController()
    const close = () => disconnect.abort()
    res.once('close', close)
    const signal = AbortSignal.any([lifetime.signal, peer.signal, disconnect.signal, AbortSignal.timeout(30_000)])
    const authorize = () => {
      if (!allowed(ctx, peer, req)) throw new RequestError(403)
      signal.throwIfAborted()
    }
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
        if (!(await store.save(input.revision, settings, authorize))) throw new RequestError(409)
        authorize()
      }
      send(res, 200, { ...store.read(), models, defaultPrompt: COMPACTION_INSTRUCTION })
    } catch (error) {
      if (!req.complete && !res.headersSent) res.setHeader('Connection', 'close')
      send(res, error instanceof RequestError ? error.status : 503)
    } finally {
      res.off('close', close)
    }
  }
  ctx.effect(function* () {
    yield () => lifetime.abort()
    yield ctx.webServer.register({ kind: 'exact', path: centerPath, auth: 'required', handler: center })
    yield ctx.webServer.register({ kind: 'exact', path: accessPath, auth: 'required', handler: handle })
    yield ctx.webServer.register({ kind: 'exact', path: settingsPath, auth: 'required', handler: handle })
  })
}
