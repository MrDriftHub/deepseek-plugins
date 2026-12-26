import type { ConnectionTrustRequest, PeerScope } from '@deepseek-ai/dsh-client-connection'
import type { WebResource, WebResourceRoute, WebRoute, WebUpgradeRoute } from '@deepseek-ai/dsh-host-webserver'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'

export type Policy = 'anonymous' | 'required' | 'deny'
export interface WebRequest extends ConnectionTrustRequest {
  method?: string
  url: URL
  transport: 'http' | 'upgrade'
  signal?: AbortSignal
  socket?: { readonly destroyed: boolean }
}
export type Admission = { kind: 'deny'; status: 401 | 403 | 503 } | { kind: 'allow'; peer?: PeerScope }
interface Rule { auth?: Policy | ((request: WebRequest) => Policy) }
type Handler = (...args: [...Parameters<WebRoute['handler']>, peer?: PeerScope]) => void | Promise<void>
export type Responder = Rule & ({ handler: Handler } | { resource: WebResource })
export type Route = Pick<WebResourceRoute, 'kind' | 'path'> & Responder
export type Upgrade = Rule & Pick<WebUpgradeRoute, 'path'> & {
  handler: (...args: [...Parameters<WebUpgradeRoute['handler']>, peer?: PeerScope]) => void | Promise<void>
}

export function policyFor(route: Rule, request: WebRequest): Policy {
  if (route.auth === undefined) return 'required'
  const policy = typeof route.auth === 'function' ? route.auth(request) : route.auth
  return policy === 'anonymous' || policy === 'required' ? policy : 'deny'
}

/**
 * The RC listener must receive Node handlers for middleware to see resource
 * requests too. Keep the matching in-process reads on the same registrations,
 * including handler entries which shadow less specific resources.
 */
export class ResourceIndex {
  private readonly exact = new Map<string, Responder>()
  private readonly prefixes = new Map<string, Responder>()
  private fallback?: Responder

  track(route: Route, remove: () => void): () => void {
    const table = route.kind === 'exact' ? this.exact : this.prefixes
    table.set(route.path, route)
    return () => {
      if (table.get(route.path) !== route) return
      table.delete(route.path)
      remove()
    }
  }

  trackFallback(route: Responder, remove: () => void): () => void {
    this.fallback = route
    return () => {
      if (this.fallback !== route) return
      this.fallback = undefined
      remove()
    }
  }

  private match(path: string): Responder | undefined {
    const exact = this.exact.get(path)
    if (exact) return exact
    for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) {
      const route = this.prefixes.get(path.slice(0, end))
      if (route) return route
    }
    return this.fallback
  }

  async read(request: Request, peer: PeerScope): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
    }
    const url = new URL(request.url)
    const route = this.match(url.pathname)
    if (!route || !('resource' in route)) return new Response(null, { status: 404 })
    const policy = policyFor(route, { url, transport: 'http', method: request.method, headers: request.headers, signal: request.signal })
    if (policy === 'deny' || peer.signal.aborted) return new Response(null, { status: 403 })
    const signal = AbortSignal.any([request.signal, peer.signal])
    const result = await route.resource(new Request(request, { signal }), peer)
    if (signal.aborted || request.method === 'HEAD') {
      await result.body?.cancel()
      signal.throwIfAborted()
      return new Response(null, result)
    }
    if (!result.body) return result
    return new Response(result.body.pipeThrough(new TransformStream(), { signal }), result)
  }
}

/** HTTP resources keep their Fetch interface and share the listener's compression and backpressure. */
export async function sendResource(resource: WebResource, req: IncomingMessage, res: ServerResponse, url: URL,
  signal: AbortSignal, peer?: PeerScope): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' })
    res.end()
    return
  }
  const headers = new Headers()
  for (const [name, values] of Object.entries(req.headers)) {
    if (typeof values === 'string') headers.set(name, values)
    else for (const value of values ?? []) headers.append(name, value)
  }
  const result = await resource(new Request(url, { method: req.method, headers, signal }), peer)
  if (signal.aborted) {
    await result.body?.cancel()
    return
  }
  result.headers.forEach((value, key) => {
    if (key !== 'set-cookie') res.setHeader(key, value)
  })
  const cookies = result.headers.getSetCookie()
  if (cookies.length) res.setHeader('set-cookie', cookies)
  res.writeHead(result.status)
  if (!result.body || req.method === 'HEAD') {
    await result.body?.cancel()
    res.end()
    return
  }
  res.flushHeaders()
  await pipeline(Readable.fromWeb(result.body as NodeReadableStream<Uint8Array>), res, { signal })
}
