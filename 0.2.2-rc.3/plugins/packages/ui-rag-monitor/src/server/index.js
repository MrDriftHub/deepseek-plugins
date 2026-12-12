import { Journal } from './journal.js'
import { domainSpec, kinds, parseQuery, report } from './metrics.js'

export const name = 'ui-rag-monitor'
const service = 'rag.retrieval.v1'
export const inject = ['storageDomain', 'webServer', 'connection', 'userAuth', service]

function account(ctx, peer) {
  if (peer?.principal?.kind !== 'dshAccount' || !(peer.signal instanceof AbortSignal) || peer.signal.aborted) return
  const identity = ctx.get('userAuth')?.identityOf(peer)
  if (!identity) return
  const { user, session, authorization } = identity
  if (!authorization.capabilities.includes('system.self.access')) return
  return {
    id: user.id, session: session.id, version: authorization.version,
    admin: authorization.role === 'admin' && authorization.capabilities.includes('platform.settings.read'),
  }
}

function handler(ctx, journal) {
  return async (req, res) => {
    const send = (status, body) => {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(JSON.stringify(body))
    }
    const denied = () => send(403, { error: '无权查看监测记录' })
    try {
      // RC WebServer supplies only request/response. The session owns this shared Peer.
      const admission = ctx.connection.admit(req)
      if ('rejection' in admission) return admission.rejection === 401 ? send(401, { error: '请登录' }) : denied()
      const { peer } = admission
      const actor = account(ctx, peer)
      if (!actor) return send(401, { error: '请登录' })
      if (req.method !== 'GET') return send(405, { error: '请求方法无效' })
      const query = parseQuery(new URL(req.url, 'http://localhost').searchParams)
      if (!query) return send(400, { error: '监测查询参数无效' })
      if (query.libraryId) {
        const library = await ctx.get(service).getLibrary(peer, query.libraryId)
        if (library?.id !== query.libraryId || library.deleting || library.closing || (!actor.admin && !library.owned))
          return denied()
        const current = account(ctx, peer)
        if (!current || current.id !== actor.id || current.session !== actor.session ||
          current.version !== actor.version || current.admin !== actor.admin) return denied()
      } else if (!actor.admin) return denied()
      if (journal.closed) return send(503, { error: '监测服务不可用' })
      send(200, report(journal.records(), query))
    } catch (error) {
      if ([401, 403, 404].includes(error?.status)) return denied()
      send(503, { error: '监测服务不可用' })
    }
  }
}

export async function apply(ctx) {
  const domain = await ctx.storageDomain.open(domainSpec)
  const journal = new Journal(domain, message => ctx.logger.warn(message))
  ctx.effect(() => () => journal.close(), 'ui-rag-monitor: persist pending records')
  for (const kind of kinds) {
    ctx.on('rag/' + kind + '-finished', event => journal.append(kind, event))
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/api/ui-rag-monitor/events',
    handler: handler(ctx, journal),
  }), 'ui-rag-monitor: authenticated metrics')
}
