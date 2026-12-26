import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { z } from 'zod'
import { canMonitor } from '../../server/reports/platform.js'
import { forPeer } from '../../server/authorization/access.js'

const key=z.string().regex(/^[0-9a-f]{64}$/)
const id=z.string().regex(/^[1-9]\d{0,18}$/).refine(n=>n.length<19 || n<='9223372036854775807')
const request=z.discriminatedUnion('action',[
  z.strictObject({key, action:z.literal('list'), search:z.string().max(100).refine(s=>!s.includes('\0') && s.isWellFormed()).default(''),
    result:z.enum(['','success','deny','failure']).default(''),
    actorType:z.enum(['','user','agent','system','anonymous','unknown']).optional(),
    relatedSession:z.string().min(1).max(128).refine(s=>!s.includes('\0') && s.isWellFormed()).optional(),
    days:z.literal([0,1,7,30,90]).optional(),
    category:z.enum(['','database','conversation','server','identity','access','configuration','resource','export']).default(''),
    pageSize:z.literal([10,20,50,100]).default(50), offset:z.int().nonnegative().default(0)}),
  z.strictObject({key, action:z.literal('detail'),id}),
  z.strictObject({key, action:z.literal('trace'),id}),
  z.strictObject({key, action:z.literal('traceDownload'),id}),
  z.strictObject({key, action:z.literal('download'),id}),
  z.strictObject({key, action:z.literal('error'),id}),
  z.strictObject({key, action:z.literal('export')}),
])

async function parse(req) {
  const origin=URL.parse(req.headers.origin)
  if (req.method!=='POST' || req.headers['content-type']?.split(';')[0].trim()!=='application/json' ||
      !origin || !['https:','http:'].includes(origin.protocol) || origin.host!==req.headers.host ||
      ![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])) return
  let length=0
  const chunks=[]
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    if ((length+=chunk.length)>2048) return
    chunks.push(chunk)
  }
  try {return request.safeParse(JSON.parse(Buffer.concat(chunks).toString())).data} catch {}
}

const headers={
  'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin',
}

async function stream(res, db, authorized, trace) {
  let before
  const closed=new AbortController()
  const stop=()=>closed.abort()
  res.once('close', stop)
  try {
    for (;;) {
      const rows=trace ? await db.traceBatch(trace.id,before??'0',trace.until) : await db.batch(before)
      if (res.destroyed || !authorized()) return false
      if (!before) res.writeHead(200, {...headers,
        'Content-Type':'application/x-ndjson; charset=utf-8',
        'Content-Disposition':trace ? 'attachment; filename="audit-trace.ndjson"' : 'attachment; filename="audit.ndjson"'})
      if (!rows.length) {
        res.end()
        return true
      }
      for (const row of rows) {
        if (res.destroyed || !authorized()) return false
        if (!res.write(JSON.stringify(row)+'\n')) await once(res,'drain',{signal:closed.signal})
      }
      if (res.destroyed || !authorized()) return false
      before=rows.at(-1).id
    }
  } finally {
    res.off('close',stop)
  }
}

export function auditHandler(ctx,store,salt,record) {
  return async function handle(req,res,peer) {
    function send(status,data={},filename) {
      if (res.destroyed || res.writableEnded) return
      if (res.headersSent) return res.destroy()
      res.writeHead(status, filename ? {...headers,'Content-Disposition':'attachment; filename="'+filename+'"'} : headers)
      res.end(JSON.stringify(data))
    }

    let log
    try {
      const body=await parse(req)
      if (!body) return send(400)
      const identity=()=>peer?.principal?.kind==='dshAccount' && !peer.signal.aborted &&
        ctx.get('userAuth')?.identityOf(peer)
      const actor=identity()
      if (!canMonitor(actor) || peer.principal.accountId!==actor.user.id) return send(403)
      const owner=actor.user.id, session=actor.session.id, version=actor.authorization.version
      const credential=createHmac('sha256',salt).update(JSON.stringify([owner,session])).digest('hex')
      if (body.key!==credential) return send(409)
      const db=store.db?.audit
      const bulk=body.action==='export' || body.action==='traceDownload'
      const download=bulk || body.action==='download' || body.action==='error'
      log=(outcome,status,error,count)=>void record({
        action:'monitoring.audit.'+body.action, outcome, actorId:owner, actorName:actor.user.displayName || actor.user.username,
        targetId:body.id ?? 'all', targetType:'audit', format:download ? bulk ? 'ndjson':'json' : undefined, req, error, status,
        requestData:{operation:body.action,id:body.id,filtered:body.action==='list' ? !!body.search : undefined,
          category:body.category,result:body.result,actorType:body.actorType,days:body.days,offset:body.offset,pageSize:body.pageSize},
        responseData:{outcome,status,count},
      })
      function authorized() {
        const now=identity()
        if (store.closed || res.destroyed || !canMonitor(now) || peer.principal.accountId!==owner ||
            now.user.id!==owner || now.session.id!==session ||
            now.authorization.version!==version || db!==store.db?.audit) return false
        return forPeer(ctx,peer).audit
      }
      function denied() {
        log('deny',403)
        return send(403)
      }
      if (!authorized()) return denied()
      if (!db) { log('failure',503); return send(503) }
      if (body.action==='list') {
        const {key,action,...query}=body
        const result=await db.list(query)
        if (!authorized()) return denied()
        // Logging every search keystroke/page would continually shift pagination.
        return send(200,result)
      }
      if (body.action==='export') {
        if (!await stream(res,db,authorized)) return denied()
        return log('success',200)
      }
      const entry=await db.get(body.id)
      if (!authorized()) return denied()
      if (!entry || (body.action==='error' && !entry.error)) {log('failure',404); return send(404)}
      if (body.action==='trace' || body.action==='traceDownload') {
        if (!entry.traceId) { log('failure',404); return send(404) }
        const rows=await db.trace(entry.traceId)
        if (!authorized()) return denied()
        if (!rows.length) { log('failure',404); return send(404) }
        if (!download) send(200,{rows})
        else if (!await stream(res,db,authorized,{id:entry.traceId,until:rows.at(-1).id})) return denied()
        return log('success',200,undefined,rows.length)
      }
      if (!download) {
        send(200,entry)
        return log('success',200)
      }
      if (body.action==='error') {
        const {id,at,requestId,actorId,actorName,actorType,source,action,outcome,targetType,targetId,method,path,error}=entry
        send(200,{id,at,requestId,actorId,actorName,actorType,source,action,outcome,targetType,targetId,method,path,error},
          'audit-'+id+'-error.json')
      } else {
        send(200,entry,'audit-'+entry.id+'.json')
      }
      log('success',200)
    } catch (error) {
      log?.('failure',503,error)
      send(503)
    }
  }
}
