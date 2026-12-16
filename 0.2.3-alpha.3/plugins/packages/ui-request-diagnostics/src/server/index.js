import { randomBytes, createHmac } from 'node:crypto'
import { z } from 'zod'
import { browserPath, kinds, maxEvidence, maxRawFields, rawLimit, pages, scopes, sources, types } from '../inspect.js'
import { Connections, ConnectionError, bootstrap, connection } from './database.js'
import { config, groupName, Store } from './store.js'
import { observe } from './observe.js'
import { canMonitor, platformReader, runtimeMonitor } from './platform.js'
import { readTokens, validPeriod } from './tokens.js'
import { requestLimit, reportedRequest } from '../request.js'

export const name = 'ui-request-diagnostics'
const ownership = 'platform.sessionOwnership.v1'
export const inject = ['storageDomain','webServer','userAuth','credentials',ownership]

const route = z.enum(['session/prompt','session/updateQueue','subagents/prompt','dsh-db/query'])
const range = z.union([1,7,14,30,90].map(n => z.literal(n)))
const calendar = z.strictObject({
  year:z.int().min(1970).max(9999),month:z.int().min(1).max(12).optional(),
}).refine(validPeriod)
const flow = z.enum([...scopes,''])
const group = z.literal('').or(groupName).default('')
const pageSize = z.literal([10,20,50,100]).default(20)
const selectedDay = z.int().min(0).max(2147483647).default(0)
const query = z.strictObject({
  days:range, flow, kind:z.enum([...kinds,'']).default(''), group,
  category:z.enum([...types,'']), offset:z.int().nonnegative(),
  pageSize,
  search:z.string().max(100),
  view:z.enum(['all','charts','failures']).default('all'),
  // Accept empty filters from older dashboards.
  dimension:z.literal('').optional(), term:z.literal('').optional(),
  selectedDay,
})
const hitsQuery = z.strictObject({
  days:range, flow:flow.default(''), group, selectedDay, pageSize, offset:z.int().nonnegative().default(0),
  until:z.int().nonnegative().optional(),
})
const webField={
  position:z.literal([0,3,4]),
  source:z.enum(['用户输入','请求字段','错误信息','响应正文']),path:z.string().max(180).refine(browserPath),
}
const rawItem=z.strictObject({
  ...webField,text:z.string().min(1).max(rawLimit),truncated:z.literal(true).optional(),
})
const excerptItem=z.strictObject({
  ...webField,group:z.int().min(-1).max(23),word:z.int().min(-1).max(63),
  before:z.string().max(100).optional(),after:z.string().max(100).optional(),original:z.literal(true).optional(),
})
const report = z.strictObject({
  request:z.strictObject({text:z.string().min(1).max(requestLimit),truncated:z.literal(true).optional()}).optional(),
  path:route, status:z.int().min(0).max(599), ms:z.int().min(0).max(86400000),
  page:z.enum([...pages,'']), mime:z.enum(['','text/html','application/xhtml+xml','application/json','text/plain','其他']),
  bytes:z.int().min(0).max(100000000), session:z.string().max(128),
  code:z.enum(['','NETWORK_ERROR','TIMEOUT','RPC_ERROR','INVALID_JSON']),
  scan:z.strictObject({
    kinds:z.array(z.enum(kinds)).max(kinds.length), sources:z.array(z.enum(sources)).max(sources.length),
    hits:z.array(z.int().min(0).max(23)).max(24), matches:z.array(z.int().min(0).max(4)).max(5),
    limited:z.boolean(), evidence:z.array(excerptItem).max(maxEvidence+3).optional(),evidenceLimited:z.boolean().optional(),
    raw:z.array(rawItem).max(maxRawFields).refine(a=>a.reduce((n,r)=>n+r.text.length,0)<=rawLimit).optional(),
  }),
})
const binding = {key:z.string().length(64),revision:z.string().max(64)}
const input = z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('init')}),
  z.strictObject({action:z.literal('database'),...binding,dbRevision:z.string().max(64),input:connection,test:z.boolean()}),
  z.strictObject({action:z.literal('read'),...binding,query}),
  z.strictObject({action:z.literal('platform'),...binding,days:range,hours:z.literal([1,24,168]).default(1)}),
  z.strictObject({action:z.literal('tokens'),...binding,days:range.optional(),calendar:calendar.optional()})
    .refine(q=>(q.days===undefined)!==(q.calendar===undefined)),
  z.strictObject({action:z.literal('hits'),...binding,query:hitsQuery}),
  z.strictObject({action:z.literal('hitDetail'),...binding,id:z.uuid(),day:z.int().min(0).max(2147483647),
    failure:z.boolean().default(false)}),
  z.strictObject({action:z.literal('save'),...binding,format:z.literal(2).optional(),value:config}),
  z.strictObject({action:z.literal('report'),...binding,event:report}),
])

async function parse(req) {
  if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return
  const origin = URL.parse(req.headers.origin)
  if (!origin || !['http:','https:'].includes(origin.protocol) || origin.host !== req.headers.host ||
      ![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])) return
  const parts = []
  let size = 0
  for await (const part of req.iterator({destroyOnReturn:false})) {
    // 256 optional replacement strings of 512 characters plus duplicated phrases and JSON escaping.
    if ((size += part.length) > 1048576) return
    parts.push(part)
  }
  try {
    const value=JSON.parse(Buffer.concat(parts).toString())
    if (size>131072 && !(value?.action==='save' && value.format===2) &&
        !(value?.action==='report' && (value.event?.request || size<=524288 && Array.isArray(value.event?.scan?.raw)))) return
    return input.safeParse(value).data
  } catch {}
}

export async function apply(ctx) {
  const routes = new Connections(await ctx.storageDomain.open(bootstrap),ctx.credentials)
  const store = new Store(routes,message => ctx.logger.warn(message))
  ctx.effect(() => () => store.close(), 'request diagnostics: flush storage')
  try {
    await routes.open()
    await store.restore()
  } catch {
    await routes.db?.close().catch(()=>{})
    routes.db = undefined
    ctx.logger.warn('监控中心数据库不可用，请检查连接配置')
  }
  ctx.effect(() => {
    const timer = setInterval(() => { void store.enqueue(() => store.prune()) }, 3600000)
    timer.unref()
    return () => clearInterval(timer)
  }, 'request diagnostics: retention')
  const runtime=runtimeMonitor(store)
  const platform=platformReader(store)
  const tokens=platformReader(store,readTokens)
  ctx.effect(()=>runtime.start(),'monitoring: minute samples')
  observe(ctx,store)
  const salt = randomBytes(32)
  const auth = ctx.get('userAuth'), owners = ctx.get(ownership)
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
      const editable = identity.authorization.capabilities.includes('platform.settings.write')
      const view = () => ({key,...store.get(),database:routes.view(editable),platform:canMonitor(identity),captureRaw:true,captureRequest:true})
      if (body.action === 'init') return send(200,view())
      if (key !== body.key || settings.revision !== body.revision) return send(409)
      const version=identity.authorization.version
      function authorized(write=false) {
        const current=auth.identityOf(peer)
        return !peer.signal.aborted && canMonitor(current) && current.user.id===owner &&
          current.session.id===identity.session.id && current.authorization.version===version &&
          (!write || current.authorization.capabilities.includes('platform.settings.write'))
      }
      if (['platform','tokens','read','hits','hitDetail'].includes(body.action)) {
        const db=store.db
        if (!db && (body.action==='platform' || body.action==='tokens')) return send(503)
        const result=body.action==='platform' ? await platform(body.days,body.hours)
          : body.action==='tokens' ? await tokens(body.calendar??body.days)
          : body.action==='hitDetail' ? await store.hitDetail(body)
          : body.action==='hits' ? await store.hits(body.query) : await store.read(body.query)
        if (!authorized()) return send(403)
        if (db!==store.db || settings.revision!==store.get().revision) return send(409)
        return send(200,result)
      }
      if ((body.action==='database' || body.action==='save') && !editable) return send(403)
      if (body.action === 'database') {
        const check = () => {
          if (!authorized(true)) throw new ConnectionError('denied')
        }
        try {
          await store.enqueue(async () => {
            await routes.update(body.input,body.dbRevision,body.test,check)
            if (!body.test) await store.restore()
          })
          if (!body.test) void runtime.capture()
          return send(200,view())
        } catch (e) { return send(422,{error:e instanceof ConnectionError ? e.reason : 'connection'}) }
      }
      if (!store.db) return send(503)
      if (body.action === 'save') {
        const next = await store.save(body.revision,{...body.value,length:0},body.format,()=>authorized(true))
        if (!authorized(true)) return send(403)
        return next ? send(200,view()) : send(409)
      }
      const e = body.event, cfg = settings.value
      if (!cfg.web || e.scan.hits.some(i => !cfg.rules[i]?.enabled)) return send(400)
      const page = cfg.check ? e.page : ''
      const category = page ? '异常网页' : !e.status ? '连接异常' : e.status >= 400 || e.code ? '接口错误' : ''
      const session = e.session && owners.ownsSession(owner,e.session) ? e.session : ''
      const saved=await store.record(owner,settings,{
        ...e, session, page, category, name:e.path, scope:'web', at:Date.now(), scan:{...e.scan,fields:[]},
        request:category && cfg.record ? reportedRequest(e.path,e.request) : undefined,
      })
      return send(saved===false?503:200)
    } catch { return send(503) }
  }
  ctx.effect(() => ctx.webServer.register({kind:'exact',path:'/api/ui-request-diagnostics',auth:'required',handler}),
    'request diagnostics: account endpoint')
}
