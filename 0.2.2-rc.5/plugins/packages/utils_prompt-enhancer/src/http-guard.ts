/**
 * Same-origin admission for the plugin's HTTP surface. The route spends model
 * budget on the Host, so a request from another site must be refused before the
 * body is read.
 * @module prompt-enhancer/http-guard
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * Refuse cross-origin and non-JSON mutations.
 * @param req - the incoming request.
 * @param res - the response used to answer a refusal.
 * @returns whether the request was refused and already answered.
 */
export function rejectUntrustedRequest(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin
  if (typeof origin === 'string') {
    if (origin === 'null') return deny(res, 'cross-origin request rejected')
    const host = req.headers.host
    let originHost: string
    try {
      originHost = new URL(origin).host
    } catch {
      // A malformed Origin cannot prove same-origin; treat it as foreign.
      return deny(res, 'invalid Origin header')
    }
    if (typeof host !== 'string' || host === '' || originHost.toLowerCase() !== host.toLowerCase()) {
      return deny(res, 'cross-origin request rejected')
    }
  }

  const site = req.headers['sec-fetch-site']
  if (typeof site === 'string' && site !== 'same-origin' && site !== 'none') {
    return deny(res, 'cross-site request rejected')
  }

  const method = (req.method ?? 'GET').toUpperCase()
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    const header = req.headers['content-type']
    if (typeof header === 'string') {
      const type = header.split(';')[0]?.trim().toLowerCase() ?? ''
      if (!/^application\/(?:[a-z0-9.+-]*\+)?json$/.test(type)) {
        return deny(res, 'content-type must be application/json')
      }
    }
  }
  return false
}

/** Answer one refusal with the stable JSON failure body. */
function deny(res: ServerResponse, message: string): boolean {
  if (!res.destroyed) {
    const body = JSON.stringify({ ok: false, error: { code: 'forbidden', message } })
    res.writeHead(403, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(body),
    })
    res.end(body)
  }
  return true
}
