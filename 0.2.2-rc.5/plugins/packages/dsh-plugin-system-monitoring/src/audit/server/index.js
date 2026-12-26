import { event } from './event.js'
import { auditHandler } from './http.js'

export function mountAudit(ctx,store,salt,record) {
  ctx.effect(() => ctx.webServer.register({
    kind:'exact', path:'/api/monitoring/audit', auth:'required', handler:auditHandler(ctx,store,salt,record),
  }), 'monitoring: security audit')
  let pending=0, missed=0
  function unavailable() {
    if (!missed++) ctx.logger.warn('安全审计写入未完成')
  }
  return function append(data) {
    const audit=store.db?.audit
    if (!audit || pending>=2048) return unavailable()
    pending++
    const enqueue=store.enqueueAudit?.bind(store) ?? store.enqueue.bind(store)
    return enqueue(async()=>{
      await audit.append(data)
      if (missed) {
        const count=missed
        await audit.append(event({action:'server.audit.gap',outcome:'failure',count,source:'Server'}))
        missed-=count
      }
    }).catch(unavailable).finally(()=>{pending--})
  }
}
