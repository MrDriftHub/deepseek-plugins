import { Service, type Context } from '@deepseek-ai/cordis'
import type WebServer from '@deepseek-ai/dsh-host-webserver'
import type { WebResource, WebResourceRoute, WebRoute, WebUpgradeRoute } from '@deepseek-ai/dsh-host-webserver'
import type { ConnectionTrustRequest, PeerAdmission, PeerScope } from '@deepseek-ai/dsh-client-connection'
import { REMOTE_STREAM_MUX_PATH } from '@deepseek-ai/dsh-api-gateway/stream-protocol'
import type { ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { json } from './http.js'
import { webCarrierKey } from './native-web-carrier.js'
import type {} from './index.js'

export const name = 'dsh-account-webserver'
export const inject = [webCarrierKey]

type Admission = PeerAdmission | { rejection: 503 }
const MUX_CLOSE_GRACE_MS = 1000

/** Only the published plugin HTTP namespace gains account admission. */
function pluginRequest(url: string): boolean {
  const path = new URL(url, 'http://dsh.invalid').pathname
  return path === '/plugins' || path.startsWith('/plugins/')
}

function denied(status: 401 | 403 | 503): Response {
  return Response.json({ error: { code: status === 503 ? 'AUTH_UNAVAILABLE' : status === 403 ? 'FORBIDDEN' : 'UNAUTHENTICATED' } }, {
    status, headers: { 'cache-control': 'no-store' },
  })
}

/** Keep a still-open response or upgraded socket within its admitted login lifetime. */
function closeOnRevocation(peer: PeerScope, target: ServerResponse | Duplex, finished: boolean, graceMs = 0): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = (): void => {
    if (graceMs === 0) target.destroy()
    else timer = setTimeout(() => { target.destroy() }, graceMs).unref()
  }
  const cleanup = (): void => {
    clearTimeout(timer)
    peer.signal.removeEventListener('abort', close)
    target.off('close', cleanup)
    if (finished) target.off('finish', cleanup)
  }
  peer.signal.addEventListener('abort', close, { once: true })
  target.once('close', cleanup)
  if (finished) target.once('finish', cleanup)
  if (peer.signal.aborted) close()
}

/**
 * Public route facade over the same official WebServer. It creates no listener
 * and changes no framework handlers or tables. In-process reads retain the
 * stock caller-admitted Peer contract; only incoming plugin HTTP is admitted.
 */
class AccountWebServer extends Service {
  constructor(ctx: Context, private readonly carrierScope: symbol) { super(ctx, 'webServer') }

  private get native(): WebServer {
    const server = this.ctx.isolate('webServer', this.carrierScope).get('webServer')
    if (server === undefined) throw new Error('Official WebServer is unavailable')
    return server
  }

  private admit(request: ConnectionTrustRequest): Admission {
    try { return this.ctx.get('userAuth')?.admitNative?.(request) ?? { rejection: 503 } }
    catch { return { rejection: 503 } }
  }

  get port() { return this.native.port }
  get host() { return this.native.host }
  get protocol() { return this.native.protocol }
  getOrigin(): string { return this.native.getOrigin() }

  private handler(handler: WebRoute['handler']): WebRoute['handler'] {
    return async (request, response) => {
      if (pluginRequest(request.url ?? '/')) {
        const admission = this.admit(request)
        if ('rejection' in admission) {
          json(response, admission.rejection, { error: { code: admission.rejection === 503 ? 'AUTH_UNAVAILABLE' : admission.rejection === 403 ? 'FORBIDDEN' : 'UNAUTHENTICATED' } })
          return
        }
        closeOnRevocation(admission.peer, response, true)
        if (admission.peer.signal.aborted) return
      }
      await handler(request, response)
    }
  }

  private resource(resource: WebResource): WebResource {
    return async (request, peer) => {
      // readResource's caller already admitted this Peer. Stock browser/module
      // resources rely on this path and do not carry browser cookies.
      if (peer !== undefined || !pluginRequest(request.url)) return resource(request, peer)
      const admission = this.admit(request)
      if ('rejection' in admission) return denied(admission.rejection)
      const signal = AbortSignal.any([request.signal, admission.peer.signal])
      const response = await resource(new Request(request, { signal }))
      if (admission.peer.signal.aborted) {
        await response.body?.cancel()
        return denied(401)
      }
      if (response.body === null) return response
      // Also end a streaming resource when logout revokes its admitted Peer.
      return new Response(response.body.pipeThrough(new TransformStream(), { signal }), {
        status: response.status, statusText: response.statusText, headers: response.headers,
      })
    }
  }

  register(route: WebRoute | WebResourceRoute): () => void {
    return this.native.register('resource' in route
      ? { ...route, resource: this.resource((request, peer) => route.resource(request, peer)) }
      : { ...route, handler: this.handler((request, response) => route.handler(request, response)) })
  }

  registerUpgrade(route: WebUpgradeRoute): () => void {
    return this.native.registerUpgrade({ ...route, handler: async (request, socket, head) => {
      if (route.path === REMOTE_STREAM_MUX_PATH) {
        const admission = this.admit(request)
        // The Gateway owns upgrade authorization and the graceful Close frame.
        // Reclaim the socket if a disconnected client never answers that frame.
        if ('peer' in admission) closeOnRevocation(admission.peer, socket, false, MUX_CLOSE_GRACE_MS)
      } else if (pluginRequest(request.url ?? '/')) {
        const admission = this.admit(request)
        if ('rejection' in admission) {
          socket.end(`HTTP/1.1 ${admission.rejection} ${admission.rejection === 503 ? 'Service Unavailable' : admission.rejection === 403 ? 'Forbidden' : 'Unauthorized'}\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n`)
          return
        }
        closeOnRevocation(admission.peer, socket, false)
        if (admission.peer.signal.aborted) return
      }
      await route.handler(request, socket, head)
    } })
  }

  registerFallback(fallback: Parameters<WebServer['registerFallback']>[0]): () => void {
    return this.native.registerFallback(typeof fallback === 'function'
      ? this.handler(fallback) : { resource: this.resource((request, peer) => fallback.resource(request, peer)) })
  }

  readResource(...args: Parameters<WebServer['readResource']>): ReturnType<WebServer['readResource']> { return this.native.readResource(...args) }
  tapIndex(...args: Parameters<WebServer['tapIndex']>): ReturnType<WebServer['tapIndex']> { return this.native.tapIndex(...args) }
  applyIndexTaps(...args: Parameters<WebServer['applyIndexTaps']>): ReturnType<WebServer['applyIndexTaps']> { return this.native.applyIndexTaps(...args) }
  collectIndexInjections(...args: Parameters<WebServer['collectIndexInjections']>): ReturnType<WebServer['collectIndexInjections']> { return this.native.collectIndexInjections(...args) }
  renderIndex(...args: Parameters<WebServer['renderIndex']>): ReturnType<WebServer['renderIndex']> { return this.native.renderIndex(...args) }
}

/** Mount outside the official listener's isolated realm, before its route consumers. */
export function apply(ctx: Context): void { new AccountWebServer(ctx, ctx.authNativeWebCarrier) }
