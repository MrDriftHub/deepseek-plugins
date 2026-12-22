import { randomBytes, createHmac } from 'node:crypto'
import { sessionOwnership } from '../../collection/observe.js'
import { canMonitor, platformReader } from '../reports/platform.js'
import { readTokens } from '../reports/tokens.js'
import { platformView, browserRuntime, forPeer, panelView, permitted } from '../authorization/access.js'
import { mountEvents } from '../../collection/service.js'
import { mountTrajectory } from '../../trajectory/server.js'
import { parse } from './input.js'

export function mountHandler(ctx, store) {
  const platform=platformReader(store)
  const tokens=platformReader(store,readTokens)
  const salt = randomBytes(32)
  const collector=mountEvents(ctx,store,salt)
  mountTrajectory(ctx,store,salt)
  const auth = ctx.get('userAuth')
  async function handler(req,res,peer) {
    function send(status, data = {}) {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
      res.end(JSON.stringify(data))
    }
    try {
      const body = await parse(req)
      if (!body) return send(400)
      const identity = peer?.principal?.kind === 'dshAccount' && !peer.signal.aborted && auth.identityOf(peer)
      if (!canMonitor(identity)) return send(403)
      const owner = identity.user.id
      const key = createHmac('sha256',salt).update(JSON.stringify([owner,identity.session.id])).digest('hex')
      const settings = store.get()
      if (body.action === 'runtime') return send(200,{key,...browserRuntime(settings,!!store.db)})
      if (body.action !== 'init' && (key !== body.key || settings.revision !== body.revision)) return send(409)
      const version=identity.authorization.version
      function authorized() {
        const current=auth.identityOf(peer)
        return !peer.signal.aborted && canMonitor(current) && current.user.id===owner &&
          current.session.id===identity.session.id && current.authorization.version===version &&
          permitted(forPeer(ctx,peer),body)
      }
      const write = body.action === 'save'
      function audit(outcome,status,next) {
        const previous=settings.value
        const changedFields=next && Object.keys(previous).filter(k=>JSON.stringify(previous[k])!==JSON.stringify(next.value[k]))
        const project=value=>changedFields && Object.fromEntries(changedFields.map(k=>[k,k==='rules' ? {groups:value.rules.length} : value[k]]))
        ctx.get('monitoring.events')?.record({
          req,actorName:identity.user.displayName || identity.user.username, targetType:'监控配置',
          action:'monitoring.settings.edit', actorId:owner, targetId:body.section ?? body.action, outcome,status,
          details:{changedFields},requestData:{section:body.section,revision:body.revision},
          responseData:{status,revision:next?.revision},beforeData:project(previous),afterData:next && project(next.value),
        })
      }
      if (body.action !== 'report' && !authorized()) {
        if (write) audit('deny',403)
        return send(403)
      }
      const view = () => ({key,...panelView(forPeer(ctx,peer),store.get(),!!store.db)})
      if (body.action === 'init') return send(200,view())
      if (['platform','tokens','read','hits','hitDetail'].includes(body.action)) {
        const db=store.db
        if (!db && (body.action==='platform' || body.action==='tokens')) return send(503)
        const result=body.action==='platform' ? await platform(body.days,body.hours)
          : body.action==='tokens' ? await tokens(body.calendar??body.days)
          : body.action==='hitDetail' ? await store.hitDetail(body)
          : body.action==='hits' ? await store.hits(body.query) : await store.read(body.query)
        if (!authorized()) return send(403)
        if (db!==store.db || settings.revision!==store.get().revision) return send(409)
        if (body.action==='platform') return send(200,platformView(result,body.page))
        return send(200,result)
      }
      if (write) {
        if (!store.db) { audit('failure',503); return send(503) }
        try {
          // A partial grant cannot overwrite the other tab's configuration.
          const access = forPeer(ctx,peer)
          const value = body.section === 'keywords'
            ? { ...settings.value, rules:body.value.rules }
            : { ...body.value, length:0, rules:body.section || !access.keywords ? settings.value.rules : body.value.rules }
          const next = await store.save(body.revision,value,body.format,authorized)
          if (!authorized()) { audit('deny',403); return send(403) }
          if (!next) { audit('failure',409); return send(409) }
          audit('success',200,next)
          return send(200,view())
        } catch {
          if (!authorized()) { audit('deny',403); return send(403) }
          audit('failure',503)
          return send(503)
        }
      }
      if (!store.db) return send(503)
      const e = body.event, cfg = settings.value
      if (!cfg.web || e.scan.hits.some(i => !cfg.rules[i]?.enabled)) return send(400)
      const owners = sessionOwnership(ctx)
      const session = e.session && typeof owners?.ownsSession === 'function' && owners.ownsSession(owner,e.session) ? e.session : ''
      const saved=await collector.report(owner,identity.session.id,settings,e,session)
      return send(saved===false?503:200)
    } catch { return send(503) }
  }
  ctx.effect(() => ctx.webServer.register({kind:'exact',path:'/api/ui-request-diagnostics',auth:'required',handler}),
    'request diagnostics: account endpoint')
  return collector
}
