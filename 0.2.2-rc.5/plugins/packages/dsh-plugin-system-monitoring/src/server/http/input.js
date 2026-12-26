import { z } from 'zod'
import { browserPath, kinds, maxEvidence, maxRawFields, rawLimit, pages, scopes, sources, types } from '../../inspect.js'
import { origins, categories, levels, recoveries } from '../../exceptions/taxonomy.js'
import { config, groupName } from '../services/store.js'
import { validPeriod } from '../reports/tokens.js'
import { requestLimit } from '../../request.js'

const route = z.enum(['session/prompt','session/updateQueue','subagents/prompt','dsh-db/query'])
const range = z.union([1,7,14,30,90].map(n => z.literal(n)))
const calendar = z.strictObject({
  year:z.int().min(1970).max(9999),month:z.int().min(1).max(12).optional(),
}).refine(validPeriod)
const flow = z.enum([...scopes,''])
const group = z.literal('').or(groupName).default('')
const pageSize = z.literal([10,20,50,100]).default(50)
const selectedDay = z.int().min(0).max(2147483647).default(0)
const query = z.strictObject({
  days:range, flow, kind:z.enum([...kinds,'']).default(''), group,
  category:z.enum([...types,...categories,'']),
  origin:z.enum([...Object.keys(origins),'']).optional(), severity:z.enum([...levels,'']).optional(),
  recovery:z.enum([...Object.keys(recoveries),'']).optional(), offset:z.int().nonnegative(),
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
  requestId:z.uuid().optional(),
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
  z.strictObject({action:z.literal('runtime')}),
  z.strictObject({action:z.literal('init')}),
  z.strictObject({action:z.literal('read'),...binding,query}),
  z.strictObject({action:z.literal('platform'),page:z.enum(['dashboard','users','server','service']).default('dashboard'),...binding,days:range,hours:z.literal([1,24,168]).default(1)}),
  z.strictObject({action:z.literal('tokens'),...binding,days:range.optional(),calendar:calendar.optional()})
    .refine(q=>(q.days===undefined)!==(q.calendar===undefined)),
  z.strictObject({action:z.literal('hits'),...binding,query:hitsQuery}),
  z.strictObject({action:z.literal('hitDetail'),...binding,id:z.uuid(),day:z.int().min(0).max(2147483647),
    failure:z.boolean().default(false)}),
  z.strictObject({action:z.literal('save'),section:z.enum(['keywords','settings']).optional(),...binding,format:z.literal(2).optional(),value:config}),
  z.strictObject({action:z.literal('report'),...binding,event:report}),
])

export async function parse(req) {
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
