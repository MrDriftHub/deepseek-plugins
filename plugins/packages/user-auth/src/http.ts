import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'
import type { AuthConfig } from './config.js'

/** Public HTTP failure without internal details. */
export class HttpError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code) }
}

/** Read a single header consistently for Connection and node:http callers. */
export function header(request: ConnectionTrustRequest, name: string): string | undefined {
  const headers = request.headers
  if (headers instanceof Headers) return headers.get(name) ?? undefined
  const value = headers[name.toLowerCase()]
  return typeof value === 'string' ? value : undefined
}

/** Reject duplicate or malformed authentication cookies. */
export function sessionCookie(request: ConnectionTrustRequest, cookieName: string): string | undefined {
  const values = (header(request, 'cookie') ?? '').split(';').map(s => s.trim()).filter(s => s.startsWith(cookieName + '='))
  if (values.length !== 1) return undefined
  const token = values[0]!.slice(cookieName.length + 1)
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined
}

export const ingressKeyHeader = 'x-dsh-ingress-key'

function authority(request: ConnectionTrustRequest, protocol: string): URL | undefined {
  const host = header(request, 'host')
  if (host === undefined || !/^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::[0-9]{1,5})?$/i.test(host)) return undefined
  try { return new URL(`${protocol}//${host}`) }
  catch { return undefined }
}

/** Derive browser authority from a loopback URL or a proven HTTPS ingress. */
export function nativeWebOrigin(request: ConnectionTrustRequest, proxySecret?: string): URL | undefined {
  const key = header(request, ingressKeyHeader)
  if (proxySecret !== undefined && key !== undefined && Buffer.byteLength(key) === Buffer.byteLength(proxySecret)
    && timingSafeEqual(Buffer.from(key), Buffer.from(proxySecret))) {
    return header(request, 'x-forwarded-proto') === 'https' ? authority(request, 'https:') : undefined
  }
  const origin = authority(request, 'http:')
  return origin && ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname) ? origin : undefined
}

export function cookieNameForOrigin(origin: URL): string {
  return origin.protocol === 'https:' ? '__Host-dsh_auth' : 'dsh_auth_dev'
}

/** Fence the deployment authority, cross-site requests and insecure transport. */
export function assertOrigin(request: ConnectionTrustRequest & { method?: string | undefined }, origin: URL, mutation: boolean, allowEntryDocument = false): void {
  if (authority(request, origin.protocol)?.host !== origin.host) throw new HttpError('FORBIDDEN', 403)
  const supplied = header(request, 'origin')
  if ((mutation && supplied !== origin.origin) || (supplied !== undefined && supplied !== origin.origin)) throw new HttpError('FORBIDDEN', 403)
  const site = header(request, 'sec-fetch-site')
  // A personal workspace can navigate to a static entry document. Account
  // data and mutations still require a same-origin request.
  if (allowEntryDocument && !mutation && request.method === 'GET'
    && header(request, 'sec-fetch-mode') === 'navigate' && header(request, 'sec-fetch-dest') === 'document') return
  if (site !== undefined && site !== 'same-origin' && site !== 'none') throw new HttpError('FORBIDDEN', 403)
}

/** Parse bounded JSON while closing stalled bodies and rejecting extra fields at the caller. */
export async function readJson(request: IncomingMessage, config: AuthConfig): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;.*)?$/i.test(header(request, 'content-type') ?? '')) throw new HttpError('JSON_REQUIRED', 415)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.requestTimeoutMs)
  const onAbort = (): void => { request.destroy() }
  controller.signal.addEventListener('abort', onAbort, { once: true })
  try {
    let bytes = 0
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > config.maxRequestBytes) throw new HttpError('BODY_TOO_LARGE', 413)
      chunks.push(buffer)
    }
    let parsed: unknown
    try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
    catch { throw new HttpError('INVALID_REQUEST', 400) }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError('INVALID_REQUEST', 400)
    return parsed as Record<string, unknown>
  } finally {
    clearTimeout(timer)
    controller.signal.removeEventListener('abort', onAbort)
  }
}

/** Require exactly the operation's declared string fields. */
export function fields(body: Record<string, unknown>, required: string[], optional: string[] = []): Record<string, string> {
  if (Object.keys(body).some(key => !required.includes(key) && !optional.includes(key)) || required.some(key => typeof body[key] !== 'string') || optional.some(key => body[key] !== undefined && typeof body[key] !== 'string')) throw new HttpError('INVALID_REQUEST', 400)
  return body as Record<string, string>
}

/** HTTP-only opaque session cookie; TLS deployment uses the __Host- prefix. */
export function cookieValue(name: string, token: string, ageSeconds: number, secure: boolean): string {
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ageSeconds}${secure ? '; Secure' : ''}`
}

/** Emit public JSON without caches or reflected internal error strings. */
export function json(response: ServerResponse, status: number, value: object, extra: Record<string, string> = {}): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...extra,
  })
  response.end(JSON.stringify(value))
}

/** Bounded fixed-window limiter keyed by the direct peer address, ignoring forwarding headers. */
export class AuthRateLimiter {
  private readonly windows = new Map<string, { until: number; count: number }>()
  constructor(private readonly config: AuthConfig) {}
  take(key: string): void {
    const now = Date.now()
    for (const [entry, window] of this.windows) if (window.until <= now) this.windows.delete(entry)
    let window = this.windows.get(key)
    if (window === undefined) {
      if (this.windows.size >= this.config.maxRateKeys) throw new HttpError('RATE_LIMITED', 429)
      window = { until: now + this.config.rateWindowMs, count: 0 }
      this.windows.set(key, window)
    }
    if (++window.count > this.config.rateLimit) throw new HttpError('RATE_LIMITED', 429)
  }
}
