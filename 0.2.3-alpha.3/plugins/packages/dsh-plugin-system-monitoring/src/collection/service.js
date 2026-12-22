import { AsyncLocalStorage } from 'node:async_hooks'
import { Context } from '@deepseek-ai/cordis'
import { event, requestInfo } from '../audit/server/event.js'
import { trackTurns } from '../events/turns.js'
import { mountAudit } from '../audit/server/index.js'
import { classify } from '../exceptions/classify.js'
import { correlation } from '../events/correlation.js'
import { recoveryTracker } from '../events/recovery.js'
import { project } from '../events/dispatch.js'
import { browserReports } from './browser.js'

function size(value) {
  const n=typeof value==='string' && /^\d+$/.test(value) ? Number(value) : value
  if (Number.isSafeInteger(n) && n>=0) return n
}

export function mountEvents(ctx, store, salt) {
  const browser=browserReports(ctx,store)
  const correlate=correlation()
  const recovery=recoveryTracker(ctx,store)
  const append=mountAudit(ctx,store,salt,record)
  const associate = trackTurns(ctx,record)
  const context = new AsyncLocalStorage()
  const requests = new WeakMap()
  const diagnostics = new WeakMap()
  const timings = new WeakMap()
  const recorded = new WeakSet()
  const completed = new WeakSet()
  const propagated = new WeakSet()
  function describe(req) {
    if (!requests.has(req)) requests.set(req, requestInfo(req))
    return requests.get(req)
  }

  // Snapshot only permitted metadata. Queued writes must not hold a request,
  // caller data, login or error object alive after the response completes.
  function record(input,sample) {
    try {
      if (store.closed || !input || typeof input.action!=='string') return
      const current=input.action==='database.persistence.read' ? undefined : context.getStore()
      const req=input.req ?? current?.request?.deref()
      if (req && !input.action.startsWith('server.')) recorded.add(req)
      // HTTP producers submit a small operation descriptor before executing.
      // A server-assigned resource id can be filled in before sending the result.
      // Never inspect the HTTP body, including on errors.
      const res=input.res
      if (res && !input.outcome) {
        const complete=()=>{
          res.off('finish',complete)
          res.off('close',complete)
          const status=res.writableFinished ? res.statusCode : 499
          const outcome=status===401 || status===403 ? 'deny' : status>=200 && status<300 ? 'success' : 'failure'
          void record({...input,req,status,outcome})
        }
        if (res.writableFinished || res.destroyed) return complete()
        res.once('finish',complete)
        res.once('close',complete)
        return
      }
      if (req && res && !input.action.startsWith('server.')) completed.add(req)
      const request=req ? describe(req) : current?.info
      let identity
      if (req) {
        try { identity=ctx.get('userAuth')?.resolveRequest?.(req) } catch {}
      }
      // A public HTTP operation cannot borrow another signed-in identity.
      // Authentication events can describe a login before a session exists.
      const actor=input.actorId
      if (input.req && actor && identity?.user?.id && actor!==identity.user.id &&
          !['anonymous','system'].includes(actor) && !input.action.startsWith('auth.')) return
      if (actor && actor!==identity?.user?.id && !input.actorName) {
        try { identity={user:ctx.get('userAuth')?.getUser?.(input.actorId)} } catch {}
      }
      const timing=req && timings.get(req)
      const response=res ?? timing?.response.deref()
      const fact=associate({...input,eventId:correlate.identify(input)})
      if (!fact.attributed && fact.details?.sessionId && fact.details?.promptId) {
        const owners=ctx.get('platform.sessionOwnership')
        const id=fact.details.sessionId
        const owner=owners?.accountOfSession?.(id) ?? owners?.accountOfToolSession?.(id)
        if (owner && owner!==actor) return
      }
      const decision=classify(fact)
      const data=event({
        requestBytes:size(req?.headers?.['content-length']),
        responseBytes:size(response?.getHeader?.('content-length')),
        durationMs:timing && Date.now()-timing.start,
        ...fact,
      },request,identity)
      if (!data) return
      if (input.action==='database.persistence.read' && Number.isSafeInteger(input.at) && input.at>0 && input.at<=data.at)
        data.at=input.at
      fact.at=data.at
      const prior=req && diagnostics.get(req)
      if (prior && input.status>=500 && !input.error) data.error=prior.detail
      // A provider can attest to an Error already seen by the host without
      // passing the Error itself. Never join by message, stack or timing.
      const repeated=prior?.ref && input.errorIdentity instanceof WeakSet &&
        WeakSet.prototype.has.call(input.errorIdentity,prior.ref.deref()) &&
        (data.actorId===prior.owner || data.actorId==='system')
      if (repeated) fact.causeId=prior.causeId
      const links=correlate.relate(fact,data,decision,req)
      if (req && data.error && ['server.log.error','server.request.error'].includes(data.action)) {
        diagnostics.set(req,{detail:data.error,causeId:links.causeId,owner:data.actorId,
          ref:input.error instanceof Error ? new WeakRef(input.error) : undefined})
      }
      recovery(fact,links,data.actorId,decision)
      Object.assign(data,links)
      if (req) browser.outcome(req,data,decision)
      // Capture both snapshots before returning to a plugin. Either consumer
      // may lag or fail without changing the other consumer or the operation.
      return context.run(null,()=>{
        try {
          // Privileged setup runs as system. Its audit retains that identity,
          // but its already observed request failure is counted only once.
          const projected=!(repeated && prior.owner!==data.actorId) && project(store,decision,{...links,message:data.error?.message},data.actorId,fact,sample)
          projected?.catch?.(()=>{})
        } catch { if (store.metrics) store.metrics.failed++ }
        return append(data)
      })
    } catch { if (store.metrics) store.metrics.failed++ }
  }
  // Only the collector can assert host attribution and assign span links.
  // Keep the descriptor live until HTTP finish so a producer may fill its result.
  function submit(input) {
    if (!input || typeof input!=='object') return
    if (input.attributed || input.spanId || input.parentSpanId || input.causeId)
      return record({...input,attributed:false,spanId:undefined,parentSpanId:undefined,causeId:undefined})
    return record(input)
  }
  ctx.effect(() => ctx.provide?.('monitoring.events', Object.freeze({record:submit})))
  ctx.effect(() => () => context.disable())
  ctx.on('webserver/request', (req,res,next) => {
    const info=describe(req)
    try { browser.begin(req,res,info.requestId) } catch { /* observation cannot block HTTP */ }
    const start=Date.now()
    timings.set(req,{start,response:new WeakRef(res)})
    // res-bound producers are registered inside next(). Run after their finish
    // listeners, so a single terminal response has one diagnostic cause.
    res.once('finish', () => {
      const status=res.statusCode
      if (status<400) return
      if (status<500 && (recorded.has(req) || info.path==='/…' || info.path==='/')) return
      const denied=[401,403,429].includes(status)
      const terminal=()=>record({
        req, action:status>=500?'server.http.error':denied?'server.http.denied':'server.http.invalid',
        outcome:denied?'deny':'failure',targetType:'http',targetId:info.path,status,
      })
      if (recorded.has(req)) queueMicrotask(()=>{if (!completed.has(req)) void terminal()})
      else void terminal()
    })
    return context.run({request:new WeakRef(req), info}, async () => {
      try { return await next() }
      catch (error) {
        void record({req, action:'server.request.error', targetType:'http', targetId:info.path,
          durationMs:Date.now()-start, outcome:'failure', error})
        // WebServer also warns on the same exception outside this request's context.
        if (error instanceof Error) propagated.add(error)
        throw error
      }
    })
  }, {prepend:true})

  // The public exporter is scoped to this fiber. Never patch console, read
  // external files, retain full argument arrays or register a process handler.
  ctx.logger.exporter?.({
    levels:{default:1},
    export({name, type, args, fiber}) {
      if (context.getStore()===null || !Array.isArray(args)) return
      // Cordis exporters are shared by sibling scopes. Ignore messages from
      // another server instance or another monitoring persistence provider.
      if (fiber) {
        const source=fiber.deref()?.ctx?.[Context.isolate]
        const local=ctx[Context.isolate]
        if (!source || source.webServer!==local.webServer ||
            source['persistence.monitoring']!==local['persistence.monitoring']) return
      }
      const error=args.find(arg=>arg instanceof Error)
      if (type==='warn' && error && propagated.delete(error)) return
      if (type==='error' || (type==='warn' && error)) {
        void record({action:'server.log.error', outcome:'failure', source:'Cordis', targetType:'plugin',
          targetId:name, origin:name==='ssh'?'ssh':undefined, error:error ?? (typeof args[0]==='string' ? args[0] : '服务器错误')})
      }
    },
  })
  return {record,report:browser.report}
}
