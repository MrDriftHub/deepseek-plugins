import { randomUUID } from 'node:crypto'
import { reportedRequest } from '../request.js'
import { classify } from '../exceptions/classify.js'
import { project } from '../events/dispatch.js'

const routes=new Map([
  ['/api/session/prompt','session/prompt'],['/api/session/updateQueue','session/updateQueue'],
  ['/api/subagents/prompt','subagents/prompt'],['/plugins/dsh-db/query','dsh-db/query'],
])

// An opaque, short-lived receipt binds one browser report to this process's
// own response, authenticated login, route and HTTP status. It grants no access.
export function browserReports(ctx,store) {
  const tickets=new Map()
  const byRequest=new WeakMap()
  function begin(req,res,requestId) {
    if (req.method!=='POST' || res.headersSent) return
    const path=routes.get(URL.parse(req.url,'http://local')?.pathname)
    if (!path) return
    const actor=ctx.get('userAuth')?.resolveRequest?.(req)
    if (!actor?.session?.id || !actor.user?.id) return
    const ticket={requestId,path,owner:actor.user.id,login:actor.session.id,eventId:randomUUID(),expires:Date.now()+300000}
    res.setHeader('X-DSH-Observation',requestId)
    byRequest.set(req,ticket)
    for (const [id,entry] of tickets) {
      if (entry.expires>Date.now() && tickets.size<4096) break
      tickets.delete(id)
    }
    tickets.set(requestId,ticket)
    res.once('finish',()=>{ticket.status=res.statusCode})
  }
  function outcome(req,data,decision) {
    const ticket=byRequest.get(req)
    if (!ticket || ticket.owner!==data.actorId || data.action==='server.log.error') return
    if (data.action.startsWith('server.http.') || data.action==='server.request.error' ||
        data.details?.status || data.action.startsWith('database.')) {
      ticket.causeId=data.causeId
      ticket.denied=['denied','validation','cancelled'].includes(decision.endReason)
    }
  }
  function report(owner,login,settings,e,session) {
    const ticket=tickets.get(e.requestId)
    if (e.requestId && (!ticket || ticket.owner!==owner || ticket.login!==login ||
        ticket.path!==e.path || ticket.status!==e.status || ticket.expires<Date.now())) return false
    const page=settings.value.check ? e.page : ''
    const input={origin:'web',status:e.status,page,code:e.code,action:e.path,
      outcome:ticket?.denied ? 'deny' : !e.status || e.code || e.status>=400 || page ? 'failure' : 'success'}
    const decision=classify(input)
    const eventId=ticket?.eventId ?? randomUUID()
    const links={eventId,spanId:eventId,requestId:ticket?.requestId,
      causeId:decision.category ? ticket?.causeId||eventId : undefined}
    return project(store,decision,links,owner,input,{settings,build:()=>({
      ...e,session,page,name:e.path,scope:'web',at:Date.now(),scan:{...e.scan,fields:[]},
      request:decision.category && settings.value.record ? reportedRequest(e.path,e.request) : undefined,
    })})
  }
  return {begin,outcome,report}
}
