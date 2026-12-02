import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAX_ICON_BYTES, MAX_PACKAGE_BYTES, MarketError, object } from './contract.js'

const uploadLimit = Math.ceil((MAX_PACKAGE_BYTES + MAX_ICON_BYTES) * 4 / 3) + 4096
export const marketCommandLimit = 64 * 1024

export function json(response: ServerResponse, status: number, data: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  response.end(JSON.stringify(data))
}

export function httpFailure(response: ServerResponse, error: unknown): void {
  if (response.headersSent) { response.destroy(); return }
  const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'MARKET_UNAVAILABLE'
  const status = error instanceof MarketError ? error.status : code === 'FORBIDDEN' ? 403 : code === 'NOT_FOUND' ? 404
    : code === 'INSTALL_CONFLICT' ? 409 : code.endsWith('TOO_LARGE') ? 413 : /^(?:INVALID_|MISSING_)/.test(code) ? 400 : 503
  json(response, status, { error: { code: status === 503 ? 'MARKET_UNAVAILABLE' : code } })
}

export function sameOrigin(request: IncomingMessage): void {
  const origin = request.headers.origin, site = request.headers['sec-fetch-site']
  if (typeof origin !== 'string' || (site !== undefined && site !== 'same-origin')) throw new MarketError('FORBIDDEN', 403)
  let url: URL
  try { url = new URL(origin) } catch { throw new MarketError('FORBIDDEN', 403) }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin || url.host !== request.headers.host) throw new MarketError('FORBIDDEN', 403)
}

export async function body(request: IncomingMessage, limit = uploadLimit): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw new MarketError('INVALID_REQUEST', 415)
  if (Number(request.headers['content-length']) > limit) throw new MarketError('UPLOAD_TOO_LARGE', 413)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk)
    size += bytes.length
    if (size > limit) throw new MarketError('UPLOAD_TOO_LARGE', 413)
    chunks.push(bytes)
  }
  let value: unknown
  try { value = JSON.parse(Buffer.concat(chunks, size).toString('utf8')) }
  catch { throw new MarketError('INVALID_REQUEST') }
  if (!object(value)) throw new MarketError('INVALID_REQUEST')
  return value
}

export function decode(value: unknown, max: number): Buffer {
  if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4 || value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new MarketError('INVALID_UPLOAD')
  const bytes = Buffer.from(value, 'base64')
  if (!bytes.length || bytes.length > max || bytes.toString('base64') !== value) throw new MarketError('INVALID_UPLOAD')
  return bytes
}
