import { accessEvent, rejection } from '../management/audit.js'

export function registerManagement(ctx, auth, management, audit) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/api/user-management', auth: 'required',
    async handler(req, res, peer) {
      let handedOff = false
      function send(status, body) {
        if (!handedOff && status >= 400) {
          audit?.(accessEvent(req, auth.identityOf(peer), undefined, status, { reason: body.error }))
        }
        if (res.destroyed || res.writableEnded) return
        res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(body))
      }
      try {
        if (req.method !== 'POST') return send(405, { error: 'method' })
        if (!auth.checkedWebOrigin(req) || ['host', 'origin', 'sec-fetch-site'].some(h =>
          req.headersDistinct?.[h]?.length > 1)) return send(403, { error: 'denied' })
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          return send(415, { error: 'format' })
        }
        const parts = []
        let bytes = 0
        for await (const part of req.iterator({ destroyOnReturn: false })) {
          const chunk = Buffer.from(part)
          if ((bytes += chunk.length) > 1024 * 1024) return send(413, { error: 'size' })
          parts.push(chunk)
        }
        let command
        try { command = JSON.parse(Buffer.concat(parts).toString('utf8')) }
        catch { return send(400, { error: 'invalid' }) }
        handedOff = true
        send(200, await management.execute(peer, command, req))
      } catch (error) {
        const { status, reason } = rejection(error)
        send(status, { error: reason })
      }
    },
  }), 'access: user management')
}
