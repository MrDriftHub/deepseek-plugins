import { Service, type Context } from '@deepseek-ai/cordis'
import * as official from '@deepseek-ai/dsh-client-connection'
import type {
  ConnectionAdmission, ConnectionFetchHandler, ConnectionIndexRequest, ConnectionIndexResponse, ConnectionTrustRequest,
  HostConnectionHandle, PeerAdmission,
} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { authOrigin } from './config.js'
import { assertOrigin, header, HttpError, json } from './http.js'
import { carrierKey } from './native-carrier.js'
import type {} from './index.js'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { readonly dshAnonymous: { readonly kind: 'dshAnonymous' } }
}

interface NativeConnectionConfig {
  publicOrigin: string
  maxRequestBodyBytes: number
}

export const name = 'dsh-account-connection'
export const inject = ['webServer', carrierKey]
export const Config: z<NativeConnectionConfig> = z.object({
  publicOrigin: z.string().required(),
  maxRequestBodyBytes: z.natural().min(1024).max(300 * 1024 * 1024).default(300 * 1024 * 1024),
})

/** Preserve the stock carrier registries while admitting only account-session Peers. */
class AccountConnection extends Service implements HostConnectionHandle {
  readonly browserPeer: HostConnectionHandle['browserPeer']

  constructor(ctx: Context, private readonly carrierScope: symbol, private readonly origin: URL) {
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
  get allowsRemoteAuthorities(): boolean { return !['127.0.0.1', '[::1]', 'localhost'].includes(this.origin.hostname) }

  createSharedFetchHandler(channel: '/api'): ConnectionFetchHandler { return this.native.createSharedFetchHandler(channel) }
  createPeer(options: Parameters<HostConnectionHandle['createPeer']>[0]) { return this.native.createPeer(options) }

  admit(request: ConnectionTrustRequest): PeerAdmission {
    return this.ctx.get('userAuth')?.admitNative?.(request) ?? { rejection: 401 }
  }

  requestRejection(request: ConnectionTrustRequest): 401 | 403 | undefined {
    const decision = this.admit(request)
    return 'rejection' in decision ? decision.rejection : undefined
  }

  admitConnection(request: ConnectionTrustRequest): ConnectionAdmission {
    const decision = this.admit(request)
    // Multiple tabs can share one platform login. Logout and expiry own its Peer lifetime.
    return 'peer' in decision ? { ...decision, release: async () => {} } : decision
  }

  authorizeIndex(request: ConnectionIndexRequest, response: ConnectionIndexResponse): boolean {
    const decision = this.indexAdmission(request)
    if ('peer' in decision) return true
    response.writeHead(decision.rejection, this.indexRejectionHeaders(decision.rejection))
    response.end()
    return false
  }

  indexAdmission(request: ConnectionIndexRequest) {
    const decision = this.admit(request)
    if ('peer' in decision) return decision
    const origin = header(request, 'origin')
    const site = header(request, 'sec-fetch-site')
    const navigation = (request.method === 'GET' || request.method === 'HEAD')
      && header(request, 'sec-fetch-mode') === 'navigate' && header(request, 'sec-fetch-dest') === 'document'
    const admissibleEntry = header(request, 'host') === this.origin.host && (origin === undefined || origin === this.origin.origin)
      && (site === undefined || site === 'same-origin' || site === 'none' || navigation)
    return { rejection: admissibleEntry ? 303 as const : 403 as const }
  }

  indexRejectionHeaders(status: 303 | 403): Record<string, string> {
    return { 'cache-control': 'no-store', ...(status === 303 ? { location: '/auth/login' } : {}) }
  }

  authenticatedUrl(_baseUrl: string): string { return new URL('/auth/login', this.origin).href }
}

async function toFetchRequest(request: IncomingMessage, url: URL, signal: AbortSignal, mode: 'buffered' | 'streaming', limit: number): Promise<Request> {
  const method = request.method ?? 'GET'
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === 'string' && name !== 'cookie' && name !== 'authorization') headers.set(name, value)
  }
  const init = { method, headers, signal }
  if (method === 'GET' || method === 'HEAD') return new Request(url, init)
  if (mode === 'streaming') {
    const body = Readable.toWeb(request) as RequestInit['body']
    return new Request(url, { ...init, body, duplex: 'half' } as RequestInit)
  }
  if (Number(header(request, 'content-length')) > limit) throw new HttpError('BODY_TOO_LARGE', 413)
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
  const origin = authOrigin(config.publicOrigin)
  const connection = new AccountConnection(ctx, ctx.authNativeCarrier, origin)

  // rc.3 accepts a proven peer through readResource; ordinary fallback renders use its shared browser peer.
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/', async resource(request) {
    const admission = connection.indexAdmission({ method: request.method, headers: Object.fromEntries(request.headers) })
    if ('rejection' in admission) {
      return new Response(null, { status: admission.rejection, headers: connection.indexRejectionHeaders(admission.rejection) })
    }
    const signal = AbortSignal.any([request.signal, admission.peer.signal])
    const index = new Request(new URL('/index.html', origin), { method: request.method, signal })
    const served = await ctx.webServer.readResource(index, admission.peer)
    signal.throwIfAborted()
    const headers = new Headers(served.headers)
    headers.set('cache-control', 'no-store')
    return new Response(served.body, { status: served.status, headers })
  } }), 'account-connection: authenticated index projection')

  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: official.CONNECT_PATH, handler: (request, response) => {
    if (connection.authorizeIndex(request, response)) { response.writeHead(303, { location: '/', 'cache-control': 'no-store' }); response.end() }
  } }), 'account-connection: native token entry')
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: official.API_PATH, async handler(request, response) {
    const disconnected = new AbortController()
    const close = () => { if (!response.writableEnded) disconnected.abort() }
    response.once('close', close)
    let signal = disconnected.signal
    try {
      assertOrigin(request, origin, request.method === 'POST')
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
          const result = await carrier.fetch(input, decision.peer)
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
  } }), 'account-connection: authorized API transport')
}
