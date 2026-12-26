import { Service, type Context } from '@deepseek-ai/cordis'
import * as official from '@deepseek-ai/dsh-client-connection'
import type {
  ConnectionAdmission, ConnectionFetchHandler, ConnectionIndexRequest, ConnectionIndexResponse, ConnectionTrustRequest,
  HostConnectionHandle, PeerAdmission, PeerScope,
} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { AccountInteractions, nativeEventResultPath } from './connection/account-interactions.js'
import { createAccountResourceReads } from './connection/account-resource-reads.js'
import { readFile } from 'node:fs/promises'
import { HttpError, ingressKeyHeader, json } from './connection/http.js'
import { carrierKey } from './native-carrier.js'
import { authentication } from './authentication.js'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { readonly dshAnonymous: { readonly kind: 'dshAnonymous' } }
}

interface NativeConnectionConfig {
  maxRequestBodyBytes: number
}

export const name = 'dsh-account-connection'
export const inject = ['webServer', carrierKey]
export const Config: z<NativeConnectionConfig> = z.object({
  maxRequestBodyBytes: z.natural().min(1024).max(300 * 1024 * 1024).default(300 * 1024 * 1024),
})

/** Preserve the stock carrier registries while admitting only account-session Peers. */
class AccountConnection extends Service implements HostConnectionHandle {
  readonly browserPeer: HostConnectionHandle['browserPeer']

  constructor(ctx: Context, private readonly carrierScope: symbol) {
    super(ctx, 'connection')
    // The pinned frontend uses this as the fallback index projection when it has no admitted Peer.
    this.browserPeer = this.native.createPeer({ principal: { kind: 'dshAnonymous' }, interactions: 'none' })
    ctx.effect(() => () => this.browserPeer.dispose())
  }

  private get native(): HostConnectionHandle {
    const transport = this.ctx.isolate('connection', this.carrierScope).get('connection')
    if (transport === undefined) throw new Error('Official Connection registry is unavailable')
    return transport
  }

  get rpc() { return this.native.rpc }
  get fetch() { return this.native.fetch }
  get allowsRemoteAuthorities(): boolean { return Boolean(process.env.DSH_AUTH_PROXY_SECRET?.trim()) }

  createSharedFetchHandler(channel: '/api'): ConnectionFetchHandler { return this.native.createSharedFetchHandler(channel) }
  createPeer(options: Parameters<HostConnectionHandle['createPeer']>[0]) { return this.native.createPeer(options) }

  admit(request: ConnectionTrustRequest): PeerAdmission {
    return authentication(this.ctx)?.admitNative?.(request) ?? { rejection: 401 }
  }

  requestRejection(request: ConnectionTrustRequest): 401 | 403 | undefined {
    const decision = this.admit(request)
    return 'rejection' in decision ? decision.rejection : undefined
  }

  admitConnection(request: ConnectionTrustRequest): ConnectionAdmission {
    const decision = this.admit(request)
    // Tabs share the login Peer. Only logout, revocation or expiry disposes it.
    return 'peer' in decision ? { peer: decision.peer, release: async () => {} } : decision
  }

  authenticatedUrl(baseUrl: string): string { return new URL('/auth/login', baseUrl).href }

  authorizeIndex(request: ConnectionIndexRequest, response: ConnectionIndexResponse): boolean {
    const decision = this.indexAdmission(request)
    if ('peer' in decision) return true
    response.writeHead(decision.rejection, this.indexRejectionHeaders(decision.rejection))
    response.end()
    return false
  }

  indexAdmission(request: ConnectionIndexRequest): { peer: PeerScope; origin: URL } | { rejection: 303 | 403 } {
    const origin = authentication(this.ctx)?.webOrigin?.(request)
    if (origin === undefined) return { rejection: 403 as const }
    const decision = this.admit(request)
    if ('peer' in decision) return { ...decision, origin }
    if (!authentication(this.ctx)?.checkedWebOrigin(request, true)) return { rejection: 403 as const }
    return { rejection: 303 as const }
  }

  indexRejectionHeaders(status: 303 | 403): Record<string, string> {
    return { 'cache-control': 'no-store', ...(status === 303 ? { location: '/auth/login' } : {}) }
  }
}

async function toFetchRequest(request: IncomingMessage, url: URL, signal: AbortSignal, mode: 'buffered' | 'streaming', limit: number): Promise<Request> {
  const method = request.method ?? 'GET'
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === 'string' && name !== 'cookie' && name !== 'authorization' && name !== ingressKeyHeader) headers.set(name, value)
  }
  const init = { method, headers, signal }
  if (method === 'GET' || method === 'HEAD') return new Request(url, init)
  if (mode === 'streaming') {
    const body = Readable.toWeb(request) as RequestInit['body']
    return new Request(url, { ...init, body, duplex: 'half' } as RequestInit)
  }
  if (Number(request.headers['content-length']) > limit) throw new HttpError('BODY_TOO_LARGE', 413)
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    signal.throwIfAborted()
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > limit) throw new HttpError('BODY_TOO_LARGE', 413)
    chunks.push(buffer)
  }
  return new Request(url, { ...init, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) })
}

async function sendResponse(request: IncomingMessage, response: ServerResponse, upstream: Response, signal: AbortSignal): Promise<void> {
  const headers: Record<string, string> = {}
  upstream.headers.forEach((value, name) => { headers[name] = value })
  if (!request.complete) headers.connection = 'close'
  response.writeHead(upstream.status, headers)
  if (upstream.body === null) response.end()
  else await pipeline(Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>), response, { signal })
}

/** Mount outside the isolated official carrier's scope. */
export async function apply(ctx: Context, config: NativeConnectionConfig): Promise<void> {
  const connection = new AccountConnection(ctx, ctx.authNativeCarrier)
  const interactions = new AccountInteractions(ctx, connection)
  const resourceReads = createAccountResourceReads(ctx, connection)

  const scriptPath = '/auth/account-interactions.js'
  const script = await readFile(new URL('../public/account-interactions.js', import.meta.url))
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: scriptPath, handler(request, response) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      json(response, 405, { error: { code: 'METHOD_NOT_ALLOWED' } }, { allow: 'GET, HEAD' })
      return
    }
    response.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store',
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    })
    response.end(request.method === 'HEAD' ? undefined : script)
  } }), 'account-connection: interaction bridge')

  ctx.on('webserver/index-inject', (table, peer) => {
    if (peer.principal.kind === 'dshAccount') {
      table.push({ kind: 'script-src', placement: 'head', src: scriptPath })
    }
  })

  // The entry route owns its login redirect and gives the fallback an admitted account Peer.
  const entry = { kind: 'exact', auth: 'anonymous' } as const
  ctx.effect(() => ctx.webServer.register({ ...entry, path: '/', async resource(request) {
    const admission = connection.indexAdmission({ method: request.method, headers: Object.fromEntries(request.headers) })
    if ('rejection' in admission) {
      return new Response(null, { status: admission.rejection, headers: connection.indexRejectionHeaders(admission.rejection) })
    }
    const signal = AbortSignal.any([request.signal, admission.peer.signal])
    const index = new Request(new URL('/index.html', admission.origin), { method: request.method, signal })
    const served = await ctx.webServer.readResource(index, admission.peer)
    signal.throwIfAborted()
    const headers = new Headers(served.headers)
    headers.set('cache-control', 'no-store')
    return new Response(served.body, { status: served.status, headers })
  } }), 'account-connection: authenticated index projection')

  ctx.effect(() => ctx.webServer.register({ ...entry, path: official.CONNECT_PATH, handler: (request, response) => {
    if (connection.authorizeIndex(request, response)) { response.writeHead(303, { location: '/', 'cache-control': 'no-store' }); response.end() }
  } }), 'account-connection: native token entry')
  const handleApi = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const disconnected = new AbortController()
    const close = () => { if (!response.writableEnded) disconnected.abort() }
    response.once('close', close)
    let signal = disconnected.signal
    try {
      const origin = authentication(ctx)?.webOrigin?.(request)
      if (origin === undefined) throw new HttpError('FORBIDDEN', 403)
      const decision = connection.admit(request)
      if ('rejection' in decision) {
        json(response, decision.rejection, { error: { code: decision.rejection === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN' } })
        return
      }
      const url = new URL(request.url ?? '/', origin)
      if (url.origin !== origin.origin) throw new HttpError('FORBIDDEN', 403)
      signal = AbortSignal.any([disconnected.signal, decision.peer.signal])
      const closeUnread = () => { if (!request.complete) request.destroy() }
      signal.addEventListener('abort', closeUnread, { once: true })
      try {
        await ctx.waterfall('connection/request', request, response, async () => {
          const carrier = connection.createSharedFetchHandler(official.API_PATH)
          const mode = carrier.requestBodyMode({ method: request.method ?? 'GET', url })
          const input = await toFetchRequest(request, url, signal, mode, config.maxRequestBodyBytes)
          const result = url.pathname === nativeEventResultPath && input.method === 'POST'
            ? await interactions.answer(input, decision.peer, carrier)
            : (await resourceReads(input, decision.peer, carrier)) ?? await carrier.fetch(input, decision.peer)
          signal.throwIfAborted()
          await sendResponse(request, response, result, signal)
        })
      } finally { signal.removeEventListener('abort', closeUnread) }
    } catch (error) {
      if (response.destroyed) return
      if (response.headersSent || signal.aborted) { response.destroy(); return }
      const status = error instanceof HttpError ? error.status : 503
      json(response, status, { error: { code: error instanceof HttpError ? error.code : 'AUTH_UNAVAILABLE' } },
        request.complete ? {} : { connection: 'close' })
    } finally { response.off('close', close) }
  }
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: official.API_PATH, handler: handleApi }),
    'account-connection: authorized API transport')
}
