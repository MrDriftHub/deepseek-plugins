/**
 * 插件 HTTP 路由的同源校验。
 *
 * 宿主 WebRoute 不带鉴权。浏览器请求带 Origin / Sec-Fetch-Site，不匹配即拒绝。
 * 没有这些头的请求（curl、单测、进程内调用）放行。
 * 写请求若带了非 JSON 的 Content-Type 也拒绝，避免跨站表单绕过预检。
 * @module dsh-db/http-guard
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * 拒绝跨站或非 JSON 写请求。
 * @returns 已拒绝并结束响应时为 true。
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

function deny(res: ServerResponse, message: string): true {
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
