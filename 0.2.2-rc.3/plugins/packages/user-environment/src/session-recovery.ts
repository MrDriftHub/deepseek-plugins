import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'

interface Recovery {
  accountOf(peer: PeerScope): string | undefined
  accountForRequest(request: IncomingMessage): string | undefined
  owns(accountId: string, sessionId: SessionId): boolean
  restore(accountId: string, sessionId: SessionId, authorized: () => boolean): Promise<void>
}

export async function readSession(request: IncomingMessage): Promise<SessionId | undefined> {
  const mediaType = request.headers['content-type']?.split(';', 1)[0]?.trim()
  if (mediaType !== 'application/json') return
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const next = Buffer.from(chunk)
    bytes += next.length
    if (bytes > 1024) return
    chunks.push(next)
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)
    || Object.keys(parsed).length !== 1 || !('sessionId' in parsed)) return
  const id = parsed.sessionId
  if (typeof id === 'string' && id.length > 0 && id.length <= 128 && !/[\x00-\x20\x7f]/u.test(id)) return SessionId(id)
}

function reply(response: ServerResponse, status: number): void {
  if (response.destroyed || response.writableEnded) return
  response.setHeader('Cache-Control', 'no-store')
  response.statusCode = status
  if (status === 503) {
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.end(JSON.stringify({ error: { code: 'WORKSPACE_EXECUTION_UNAVAILABLE' } }))
  } else {
    response.end()
  }
}

/** Await the same restore used by the official Session controller, without changing the selected conversation. */
export function registerAccountRecovery(ctx: Context, recovery: Recovery): void {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/session-recovery/v1/activate',
    async handler(request, response) {
      if (request.method !== 'POST') return reply(response, 405)
      const admission = ctx.connection.admit(request)
      if ('rejection' in admission) return reply(response, admission.rejection)
      const { peer } = admission
      const accountId = recovery.accountOf(peer)
      if (accountId === undefined) return reply(response, 401)
      try {
        if (recovery.accountForRequest(request) !== accountId) return reply(response, 403)
      } catch {
        return reply(response, 403)
      }
      const sessionId = await readSession(request).catch(() => undefined)
      if (sessionId === undefined) {
        response.setHeader('Connection', 'close')
        return reply(response, 400)
      }
      const authorized = () => !response.destroyed && recovery.accountOf(peer) === accountId && recovery.owns(accountId, sessionId)
      if (!authorized()) return reply(response, 403)
      try {
        await recovery.restore(accountId, sessionId, authorized)
      } catch {
        return reply(response, authorized() ? 503 : 403)
      }
      reply(response, authorized() ? 204 : 403)
    },
  }), 'account sessions: authenticated execution recovery')
}
