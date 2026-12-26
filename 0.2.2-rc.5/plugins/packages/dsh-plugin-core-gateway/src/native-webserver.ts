import { Service, type Context } from '@deepseek-ai/cordis'
import type WebServer from '@deepseek-ai/dsh-host-webserver'
import { renderIndexInjections, type IndexInjection, type WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { PeerScope } from '@deepseek-ai/dsh-client-connection'
import { REMOTE_STREAM_MUX_PATH } from '@deepseek-ai/dsh-api-gateway/stream-protocol'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { authentication } from './authentication.js'
import { webCarrierKey } from './native-web-carrier.js'
import { ResourceIndex, policyFor, sendResource } from './connection/web-routes.js'
import type { Admission, Policy, Responder, Route, Upgrade, WebRequest } from './connection/web-routes.js'

export const name = 'dsh-account-webserver'
export const inject = [webCarrierKey]

declare module '@deepseek-ai/cordis' {
  interface Events {
    'webserver/authorize'(request: WebRequest, policy: Policy): Admission | undefined
    'webserver/request'(request: IncomingMessage, response: ServerResponse, next: () => Promise<void>): Promise<void>
    'webserver/upgrade'(request: IncomingMessage, socket: Duplex, head: Buffer, peer: PeerScope | undefined,
      next: () => Promise<void>): Promise<void>
  }
}

const MUX_CLOSE_GRACE_MS = 1000
const denied = { 401: 'Unauthorized', 403: 'Forbidden', 503: 'Service Unavailable' } as const

function pluginRequest(path: string): boolean {
  return path === '/plugins' || path.startsWith('/plugins/')
}

/** Keep a still-open response or upgraded socket within its admitted login lifetime. */
function closeOnRevocation(peer: PeerScope, target: ServerResponse | Duplex, graceMs = 0): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = (): void => {
    if (graceMs === 0) target.destroy()
    else timer = setTimeout(() => { target.destroy() }, graceMs).unref()
  }
  const cleanup = (): void => {
    clearTimeout(timer)
    peer.signal.removeEventListener('abort', close)
    target.off('close', cleanup)
    target.off('finish', cleanup)
  }
  peer.signal.addEventListener('abort', close, { once: true })
  target.once('close', cleanup)
  if ('writeHead' in target) target.once('finish', cleanup)
  if (peer.signal.aborted) close()
}

/** Keep the official listener and route tables isolated. Only this service registers public routes. */
class AccountWebServer extends Service {
  private readonly resources = new ResourceIndex()

  constructor(ctx: Context, private readonly carrierScope: symbol) { super(ctx, 'webServer') }

  private get native(): WebServer {
    const server = this.ctx.isolate('webServer', this.carrierScope).get('webServer')
    if (!server) throw new Error('Official WebServer is unavailable')
    return server
  }

  get port() { return this.native.port }
  get host() { return this.native.host }
  get protocol() { return this.native.protocol }
  getOrigin(): string { return this.native.getOrigin() }

  private authorize(request: WebRequest, route: Responder | Upgrade): Admission {
    const policy = policyFor(route, request)
    if (policy === 'deny') return { kind: 'deny', status: 403 }
    const admission = this.ctx.bail(this, 'webserver/authorize', request, policy)
    if (admission === undefined) return { kind: 'deny', status: 503 }
    if (admission.kind === 'deny') return admission
    if (admission.peer === undefined) {
      return policy === 'anonymous' && !pluginRequest(request.url.pathname) ? admission : { kind: 'deny', status: 503 }
    }
    return admission.peer.signal.aborted ? { kind: 'deny', status: 401 } : admission
  }

  private handler(route: Responder): WebRoute['handler'] {
    return async (req, res) => {
      await this.ctx.waterfall(this, 'webserver/request', req, res, async () => {
        const url = new URL(req.url ?? '/', 'http://x')
        const disconnected = new AbortController()
        const close = () => disconnected.abort()
        res.once('close', close)
        res.once('finish', () => res.off('close', close))
        const admission = this.authorize({
          url, transport: 'http', headers: req.headers, method: req.method, socket: req.socket, signal: disconnected.signal,
        }, route)
        if (req.socket.destroyed || res.destroyed) return
        if (admission.kind === 'deny') {
          res.writeHead(admission.status, { 'cache-control': 'no-store' })
          res.end(denied[admission.status])
          return
        }
        const peer = admission.peer
        if (peer && (pluginRequest(url.pathname) || 'resource' in route)) closeOnRevocation(peer, res)
        if ('resource' in route) {
          const signal = peer ? AbortSignal.any([peer.signal, disconnected.signal]) : disconnected.signal
          await sendResource(route.resource, req, res, url, signal, peer)
        } else await route.handler(req, res, peer)
      })
    }
  }

  register(route: Route): () => void {
    const { kind, path } = route
    return this.resources.track(route, this.native.register({ kind, path, handler: this.handler(route) }))
  }

  registerFallback(fallback: WebRoute['handler'] | Responder): () => void {
    const route = typeof fallback === 'function' ? { handler: fallback } : fallback
    return this.resources.trackFallback(route, this.native.registerFallback(this.handler(route)))
  }

  registerUpgrade(route: Upgrade): () => void {
    return this.native.registerUpgrade({ path: route.path, handler: async (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://x')
      const admission = this.authorize({ url, transport: 'upgrade', headers: req.headers, method: req.method, socket }, route)
      if (socket.destroyed) return
      if (admission.kind === 'deny') {
        socket.end('HTTP/1.1 ' + admission.status + ' ' + denied[admission.status] +
          '\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n')
        return
      }
      const peer = admission.peer
      // Give the official stream mux time to complete its graceful Close handshake.
      if (peer) closeOnRevocation(peer, socket, url.pathname === REMOTE_STREAM_MUX_PATH ? MUX_CLOSE_GRACE_MS : 0)
      await this.ctx.waterfall(this, 'webserver/upgrade', req, socket, head, peer, async () => {
        if (!socket.destroyed && !peer?.signal.aborted) await route.handler(req, socket, head, peer)
      })
    } })
  }

  readResource(request: Request, peer: PeerScope): Promise<Response> { return this.resources.read(request, peer) }
  tapIndex(...args: Parameters<WebServer['tapIndex']>) { return this.native.tapIndex(...args) }
  applyIndexTaps(...args: Parameters<WebServer['applyIndexTaps']>) { return this.native.applyIndexTaps(...args) }

  // RC's native collector broadcasts without a subject. Keep account boot data in this service realm.
  collectIndexInjections(peer: PeerScope): IndexInjection[] {
    const rows: IndexInjection[] = []
    this.ctx.emit(this, 'webserver/index-inject', rows, peer)
    return rows
  }

  renderIndex(html: string, peer: PeerScope): string {
    return this.applyIndexTaps(renderIndexInjections(html, this.collectIndexInjections(peer)))
  }
}

export function apply(ctx: Context): void {
  ctx.on('webserver/authorize', (request, policy) => {
    const auth = authentication(ctx)
    if (!auth?.admitNative) return { kind: 'deny', status: 503 }
    const facts = { ...request, url: request.url.href }
    if (auth.webOrigin(facts) === undefined) return { kind: 'deny', status: 403 }
    if (policy === 'anonymous' && !pluginRequest(request.url.pathname)) return { kind: 'allow' }
    const admission = auth.admitNative(facts)
    return 'peer' in admission ? { kind: 'allow', peer: admission.peer } : { kind: 'deny', status: admission.rejection }
  })
  new AccountWebServer(ctx, ctx.authNativeWebCarrier)
}
