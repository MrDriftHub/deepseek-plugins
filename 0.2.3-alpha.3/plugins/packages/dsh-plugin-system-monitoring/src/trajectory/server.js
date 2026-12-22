import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { z } from 'zod'
import { forPeer } from '../server/authorization/access.js'
import { canMonitor } from '../server/reports/platform.js'
import { project, redact } from './projection.js'

const key=z.string().regex(/^[a-f0-9]{64}$/)
const id=z.string().min(1).max(256).refine(x=>x.isWellFormed() && !/[\x00-\x1f]/.test(x))
const pagination={offset:z.int().min(0).default(0),pageSize:z.literal([10,20,50,100]).default(50)}
const schema=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('list'),key,...pagination,
    search:z.string().trim().max(128).refine(x=>x.isWellFormed() && !x.includes('\0')).default('')}),
  z.strictObject({action:z.literal('read'),key,id,...pagination,view:z.enum(['chat','trajectory'])}),
  z.strictObject({action:z.literal('export'),key,id}),
])

const headers={
  'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin',
}
async function parse(req) {
  const origin=URL.parse(req.headers.origin)
  if (req.method!=='POST' || req.headers['content-type']?.split(';')[0].trim()!=='application/json' ||
    !origin || !['https:','http:'].includes(origin.protocol) || origin.host!==req.headers.host ||
    ![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])) return
  const chunks=[]
  let bytes=0
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    if ((bytes+=chunk.length)>4096) return
    chunks.push(chunk)
  }
  try {return schema.safeParse(JSON.parse(Buffer.concat(chunks).toString())).data} catch {}
}

class Denied extends Error {}

// Ownership comes from the active workspace directory. A title, a directory
// path or even knowledge of a stored session ID never confers access.
function subject(owners,auth,session) {
  const accountId=owners.accountOfSession(session.id)
  if (!accountId || !owners.ownsSession(accountId,session.id)) return
  const user=auth.getUser(accountId)
  return {
    ...session, title:redact(session.title) || session.id, accountId,
    displayName:user?.displayName || '',username:user?.username || '',
    ordinary:owners.isOrdinarySession(accountId,session.id),
  }
}

function excerpt(text,term) {
  const pos=text.toLowerCase().indexOf(term)
  if (pos<0) return
  const start=Math.max(0,pos-28), end=pos+term.length+70
  return (start?'…':'')+text.slice(start,end).replace(/\s+/g,' ')+(end<text.length?'…':'')
}

async function threads(repo,owners,auth,body,guard) {
  const sessions=await repo.sessions(null)
  guard()
  const term=body.search.toLowerCase()
  const rows=new Map()
  const unmatched=new Map()
  for (const session of sessions) {
    const thread=subject(owners,auth,session)
    if (!thread) continue
    const byName=[thread.title,thread.id,thread.displayName,thread.username,thread.accountId]
      .some(value=>value.toLowerCase().includes(term))
    if (byName) rows.set(thread.id,thread)
    else unmatched.set(thread.id,thread)
  }
  if (term && unmatched.size) {
    for await (const batch of repo.candidates([...unmatched.keys()],body.search)) {
      guard()
      for (const row of batch) {
        const thread=unmatched.get(row.id)
        if (!thread) continue
        const event=project(row)
        const match=excerpt([event.tool,event.text].filter(Boolean).join(' '),term)
        if (match) {
          rows.set(row.id,{...thread, match, position:row.seq})
          unmatched.delete(row.id)
        }
      }
      if (!unmatched.size) break
    }
  }
  guard()
  const live=Array.from(rows.values()).filter(thread=>owners.ownsSession(thread.accountId,thread.id))
  live.sort((a,b)=>b.updated-a.updated || a.id.localeCompare(b.id))
  return {count:live.length,rows:live.slice(body.offset,body.offset+body.pageSize)}
}

// Stream one stable prefix. Every row uses the same projection as the UI.
// Never emit a complete JSON document after an interrupted or revoked export.
async function download(res,repo,thread,guard) {
  const closed=new AbortController()
  const stop=()=>closed.abort()
  res.once('close',stop)
  async function write(text) {
    guard()
    if (!res.write(text)) await once(res,'drain',{signal:closed.signal})
  }
  try {
    guard()
    res.writeHead(200,{...headers,'Content-Disposition':'attachment; filename="chat-trajectory.json"'})
    await write('{"session":'+JSON.stringify(thread))
    // Use two bounded keyset scans. Chat is independently readable without
    // buffering an entire thread in memory or exposing context-only messages.
    for (const field of ['chat','trajectory']) {
      await write(',"'+field+'":[')
      let offset=0, first=true
      while (offset<thread.count) {
        guard()
        const page=await repo.page({id:thread.id,until:thread.count,offset,limit:50,chat:false})
        guard()
        if (!page.rows.length || page.rows.some((row,i)=>row.seq!==offset+i)) throw new Error('Interrupted session')
        const selected=field==='trajectory'?page.rows:page.rows.filter(({event})=>
          event.type==='assistant/message' || (event.type==='user/message' && event.data.source?.kind==='user'))
        if (selected.length) {
          await write((first?'\n':',\n')+selected.map(row=>JSON.stringify(project(row))).join(',\n'))
          first=false
        }
        offset+=page.rows.length
      }
      await write('\n]')
    }
    guard()
    res.end('}\n')
  } finally {res.off('close',stop)}
}

export function trajectoryHandler(ctx,store,salt) {
  return async function handler(req,res,peer) {
    const send=(status,data={})=>{
      if (res.destroyed || res.writableEnded) return
      if (res.headersSent) return res.destroy()
      res.writeHead(status,headers)
      res.end(JSON.stringify(data))
    }
    let actor,body,target
    function audit(outcome,count) {
      void ctx.get('monitoring.events')?.record({
        action:'monitoring.trajectory.'+(body?.search ? 'search' : body?.action??'read'),req,outcome,
        requestData:{operation:body?.action,view:body?.view,pageSize:body?.pageSize,offset:body?.offset},
        responseData:{outcome,count},
        actorId:actor?.user?.id,actorName:actor?.user?.displayName || actor?.user?.username,
        targetType:'聊天线程',targetId:target?.id || body?.id,
        details:{resource:target?.accountId,count,format:body?.action==='export'?'json':body?.view},
      })
    }
    try {
      const auth=ctx.get('userAuth')
      // Cordis can return a new traced service proxy on each lookup. Check
      // the current authenticated identity and session, not the proxy object.
      const identity=()=>peer?.principal?.kind==='dshAccount' && !peer.signal.aborted &&
        ctx.get('userAuth')?.identityOf(peer)
      actor=identity()
      if (!canMonitor(actor) || peer.principal.accountId!==actor.user.id) throw new Denied()
      body=await parse(req)
      if (!body) return send(400)
      const owner=actor.user.id, session=actor.session.id, version=actor.authorization.version
      const binding=createHmac('sha256',salt).update(JSON.stringify([owner,session])).digest('hex')
      if (body.key!==binding) throw new Denied()
      const repo=store.db?.trajectory
      const owners=ctx.get('platform.sessionOwnership')
      function guard() {
        const current=identity()
        if (!canMonitor(current) || current.user.id!==owner || current.session.id!==session ||
            current.authorization.version!==version || !forPeer(ctx,peer).trajectory ||
            peer.principal.accountId!==owner) throw new Denied()
        if (store.closed || !repo || repo!==store.db?.trajectory || !owners?.accountScopedReads ||
            owners!==ctx.get('platform.sessionOwnership') || res.destroyed) throw new Error('Unavailable')
        if (target && !owners.ownsSession(target.accountId,target.id)) throw new Denied()
      }
      guard()
      if (body.action==='list') {
        const result=await threads(repo,owners,auth,body,guard)
        guard()
        send(200,result)
        audit('success',result.count)
        return
      }
      const accountId=owners.accountOfSession(body.id)
      if (!accountId || !owners.ownsSession(accountId,body.id)) throw new Denied()
      const [snapshot]=await repo.sessions([body.id])
      guard()
      if (snapshot?.id!==body.id) { audit('failure'); return send(404) }
      target=subject(owners,auth,snapshot)
      if (!target || target.accountId!==accountId) throw new Denied()
      if (body.action==='export') {
        await download(res,repo,target,guard)
        audit('success',target.count)
        return
      }
      const page=await repo.page({id:body.id,until:target.count,offset:body.offset,
        limit:body.pageSize,chat:body.view==='chat'})
      guard()
      send(200,{thread:target,count:page.count,rows:page.rows.map(project)})
      audit('success',page.rows.length)
    } catch (error) {
      const deny=error instanceof Denied
      audit(deny?'deny':'failure')
      send(deny?403:503)
    }
  }
}

export function mountTrajectory(ctx,store,salt) {
  ctx.effect(()=>ctx.webServer.register({kind:'exact',path:'/api/monitoring/trajectory',auth:'required',
    handler:trajectoryHandler(ctx,store,salt)}),'monitoring: chat and trajectory reader')
}
