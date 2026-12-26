import type { monitoringAccess } from '../../permissions.js'
import { classifyPage, inspector, maxEvidence } from '../../inspect.js'
import { Submissions } from '../composer/phrases.ts'
import { webRequest } from '../../request.js'

export type Replacement = {phrase:string; replacement:string}
export type Rule = {name:string; words:string[]; replacements?:Replacement[]; scope:string[]; enabled:boolean}
export type Settings = {
  model:boolean; web:boolean; tools:boolean; check:boolean; record:boolean
  length:number; keep:number; roll:number; rules:Rule[]
}
export type Access = ReturnType<typeof monitoringAccess>
interface Binding { key:string; revision:string }
export type BrowserRule = Omit<Rule,'name'>
export interface Runtime extends Binding {
  value:Pick<Settings,'web'|'check'|'record'> & {rules:BrowserRule[]}
  captureRaw:boolean
  captureRequest:boolean
  connected:boolean
}
export interface Bootstrap extends Binding {
  groups:string[]
  value?:Settings
  connected:boolean
  editable:boolean
}
export type EditorState = Bootstrap & {value:Settings}
export interface Row {
  day:number; name:string; flow:string; status:number; category:string; code:string; size:string; page:string
  groups:string[]; kinds:string[]; sources:string[]; positions:string[]
}
export interface Total extends Row { count:number; elapsed:number; timed:number }
export interface Failure extends Row {
  id:string; at:number; bytes:number|null; ms:number|null; mime:string; limited:boolean
  origin?:string; severity?:string; originalSeverity?:string; recovery?:string; recoveredAt?:number; endReason?:string; message?:string
  eventId?:string; requestId?:string; traceId?:string; causeId?:string; runId?:string
  operationId?:string; spanId?:string; parentSpanId?:string; attempt?:number
  affected?:number; affectedCalls?:Array<{origin:string;name:string;code:string;at:number}>
}
export interface Data {today:number; totals:Total[]; users:Array<{name:string;active:number}>; sessions:number; failures:Failure[]; count:number}
export interface TokenTotals {
  day:number; requests:number; reported:number; input:number; output:number
  days?:number; observed?:number
}
export interface TokenDay extends TokenTotals {
  model:string; cacheReported:number; read:number; miss:number; write:number; writeReported:number
}
export type TokenPeriod = number | {year:number;month?:number}
export interface TokenReport {today:number; firstDay:number; daily:TokenDay[]; history:TokenTotals[]}
export interface PlatformDay {
  day:number; active:number; model:number; web:number; tools:number; errors:number; hits:number
  requestErrors:number; requestMs:number; requestTimed:number
  reported:number; input:number; output:number
}
interface Usage {
  netRx:number|null; netTx:number|null; diskAvailable:number|null; pending:number|null
  inflight:number|null; peak:number|null; latency:number|null
  poolTotal:number|null; poolIdle:number|null; poolWaiting:number|null
  processCpu:number|null; processRss:number|null; containerCpu:number|null; containerMemory:number|null
}
export interface PlatformData {
  today:number; minute:number; step:number; active:number; daily:PlatformDay[]
  history:Array<Usage & {slot:number}>
  latest:null | Usage & {
    minute:number; cpuLimit:number|null; memoryLimit:number|null; diskTotal:number|null
    pending:number; dropped:number; failed:number
  }
}
export interface Query {
  days:number; flow:string; group:string; category:string; offset:number; pageSize:number
  search:string; origin:string; severity:string; recovery:string
}
export type HitQuery = Pick<Query,'days'|'flow'|'group'|'offset'|'pageSize'> & {selectedDay:number; until?:number}
export interface Hit extends Pick<Row,'day'|'name'|'flow'|'category'|'groups'|'positions'> {
  id:string; at:number|null; ms:number|null; count:number
}
export interface HitPage {rows:Hit[];count:number;until?:number}
export interface HitDetail {
  request?:{text:string;truncated?:boolean}
  raw?:Array<{source:string;position:string;path:string;text:string;truncated?:boolean;original?:boolean}>
  items:Array<{group:string;phrase:string;source:string;position:string;path:string
    before?:string;after?:string;original?:boolean}>
  limited:boolean;missing?:boolean
}
export const emptyLog = {category:'',origin:'',severity:'',recovery:'',offset:0,search:''}
export const defaults:Query = {days:14,pageSize:50,flow:'',group:'',...emptyLog}
const endpoint = '/api/ui-request-diagnostics'
const paths = new Map([
  ['/api/session/prompt','session/prompt'], ['/api/session/updateQueue','session/updateQueue'],
  ['/api/subagents/prompt','subagents/prompt'], ['/plugins/dsh-db/query','dsh-db/query'],
])

async function post<T>(body:object, signal:AbortSignal):Promise<T> {
  const response = await fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  if (response.status === 409) throw new Error('配置或登录状态已变化，请刷新后重试')
  if (response.status===403) throw new Error('登录状态或权限已变化，请刷新后重试')
  if (response.status===400 && 'action' in body && body.action==='hits') throw new Error('命中记录查询条件无效')
  if (response.status===400 && 'action' in body && body.action==='tokens') throw new Error('词元查询条件无效')
  if (response.status === 400) throw new Error('请检查配置，最多 24 组、共 256 条，每条最多 512 个字符')
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('监控中心服务暂不可用')
  return response.json()
}

async function sample(response:Response) {
  if (!response.body || Number(response.headers.get('content-length')) > 131072) return ''
  const reader = response.clone().body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  const timer = setTimeout(() => { void reader.cancel().catch(() => {}) }, 5000)
  let text = ''
  try {
    while (text.length < 32768) {
      const {value,done} = await reader.read()
      if (done) break
      text += decoder.decode(value.subarray(0,32768-text.length),{stream:true})
    }
    return text + decoder.decode()
  } finally {
    clearTimeout(timer)
    void reader.cancel().catch(() => {})
  }
}

// Isolated compatibility adapter for DSH Web's same-origin business JSON posts.
// Never read a Request stream or return a substituted response to the caller.
export function observeBrowser(current:() => Runtime|undefined, report:(config:Runtime,event:object) => void, submissions?:Submissions) {
  const original = globalThis.fetch
  let active = true
  const wrapped:typeof fetch = function(input,init) {
    const start = performance.now()
    const result = original.call(globalThis,input,init)
    try {
      const state = active && current()
      if (!state || !state.connected || !state.value.web || init?.method !== 'POST' || typeof init.body !== 'string' || input instanceof Request) return result
      const url = new URL(input,document.baseURI)
      const path = paths.get(url.pathname)
      if (!path || url.origin !== location.origin) return result
      const bytes = new Blob([init.body]).size
      const scan = inspector(state.value.rules)
      let before:ReturnType<Submissions['take']>
      let session = ''
      let failureInput:unknown
      if (bytes < 1024*1024) {
        const parsed = JSON.parse(init.body)
        const payload = parsed?.payload?.args?.request ?? parsed?.payload?.args ?? parsed?.payload ?? parsed
        if (state.value.record && state.captureRequest) failureInput=payload
        if (typeof payload?.sessionId === 'string') session = payload.sessionId
        if (path!=='dsh-db/query') before=submissions?.take(state,path,payload)
        if (path==='dsh-db/query') scan.inspect(payload.sql,'请求字段','request.sql')
        else if (path==='session/updateQueue' && payload.action?.content)
          scan.inspect(payload.action.content,'用户输入','request.action.content')
        else if (payload.content) scan.inspect(payload.content,'用户输入','request.content')
        else scan.inspect({text:payload.text,prompt:payload.prompt},'用户输入','request')
      }
      const finish = async (response?:Response,error?:Error) => {
        const timedOut = error?.name === 'TimeoutError' || init.signal?.reason?.name === 'TimeoutError'
        if (!active || (!timedOut && (init.signal?.aborted || error?.name === 'AbortError'))) return
        const ms = Math.round(performance.now()-start)
        const type = response?.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || ''
        const mime = ['','application/json','text/html','application/xhtml+xml','text/plain'].includes(type) ? type : '其他'
        const text = response && type !== 'multipart/form-data' ? await sample(response).catch(() => '') : ''
        let code = !response ? timedOut ? 'TIMEOUT' : 'NETWORK_ERROR' : ''
        const page = state.value.check ? classifyPage(mime,text) : ''
        if (text) {
          scan.response(text,text.length>=32768)
          try {
            const body = JSON.parse(text)
            if (body?.result?.ok === false || body?.ok === false || body?.error || !response?.ok) {
              code = 'RPC_ERROR'
              scan.error(body?.result?.error?.message ?? body?.error?.message ?? body?.message ?? body?.error)
            }
          } catch {
            if (!page && text.length < 32768) code = 'INVALID_JSON'
            if (!response?.ok && mime==='text/plain') scan.error(text)
          }
        }
        if (!response?.ok && !text) scan.error(code)
        const failed=!response?.ok || !!page || !!code
        const {fields:_, ...reduced} = scan.result(true,failed && state.value.record,
          state.captureRaw===true,before?.mapped)
        if (before?.hits.length) {
          reduced.hits = [...new Set([...before.hits,...reduced.hits])].sort((a,b)=>a-b)
          if (!reduced.matches.includes(0)) reduced.matches.unshift(0)
          const current=reduced.evidence ?? []
          const samples=[...before.evidence,...current.filter(e=>e.group>=0)]
          reduced.evidence=[...samples.slice(0,maxEvidence),...current.filter(e=>e.group<0)]
          reduced.evidenceLimited=before.clipped || reduced.evidenceLimited || samples.length>maxEvidence
        }
        if (bytes >= 1024*1024) reduced.limited = true
        if (!active || (init.signal?.aborted && !timedOut)) return
        const requestId=response?.headers.get('X-DSH-Observation')
        const event={path,session,bytes,ms,mime,code,page,status:response?.status ?? 0,scan:reduced,
          ...(requestId && /^[a-f0-9-]{36}$/.test(requestId) ? {requestId} : {})}
        const request=failed && failureInput && webRequest(path,failureInput)
        report(state,request ? {...event,request} : event)
      }
      void result.then(res => finish(res),err => finish(undefined,err)).catch(() => {})
    } catch { /* Never interfere with a business call. */ }
    return result
  }
  globalThis.fetch = wrapped
  return () => {
    active = false
    if (globalThis.fetch === wrapped) globalThis.fetch = original
  }
}

export class Service {
  readonly submissions = new Submissions()
  private lifetime = new AbortController()
  private current?:Runtime
  private loading?:Promise<Runtime>
  private stop?:() => void
  private timer?:number
  private binding(s:Binding) { return {key:s.key,revision:s.revision} }
  async forSubmission() {
    const state=this.current ?? await this.runtime()
    if (!state || this.lifetime.signal.aborted) throw new Error('账号状态已变化，请刷新后重试')
    if (!state.connected) throw new Error('监控服务暂不可用')
    return state
  }
  start() {
    const refresh = () => { void this.runtime().catch(() => {}) }
    refresh()
    this.timer = window.setInterval(refresh,60000)
    this.stop = observeBrowser(() => this.current,(state,event) => {
      void post({action:'report',...this.binding(state),event},this.lifetime.signal).catch(refresh)
    },this.submissions)
    return () => {
      this.lifetime.abort()
      this.stop?.()
      this.current = undefined
      window.clearInterval(this.timer)
    }
  }
  private runtime() {
    if (!this.loading) {
      const pending = post<Runtime>({action:'runtime'},this.lifetime.signal).then(state => {
        if (this.loading === pending && !this.lifetime.signal.aborted) this.current = state
        return this.current ?? state
      }).finally(() => { if (this.loading === pending) this.loading = undefined })
      this.loading = pending
    }
    return this.loading
  }
  private refreshRuntime() {
    this.loading = undefined
    this.current = undefined
    void this.runtime().catch(() => {})
  }
  init(signal:AbortSignal) {
    return post<Bootstrap>({action:'init'},signal)
  }
  async save(state:Bootstrap,value:Settings,section:'keywords'|'settings') {
    const updated = await post<EditorState>({action:'save',section,format:2,...this.binding(state),value},this.lifetime.signal)
    this.refreshRuntime()
    return updated
  }
  hits(state:Bootstrap,query:HitQuery,signal:AbortSignal) {
    return post<HitPage>({action:'hits',...this.binding(state),query},signal)
  }
  hitDetail(state:Bootstrap,id:string,day:number,failure:boolean,signal:AbortSignal) {
    return post<HitDetail>({action:'hitDetail',...this.binding(state),id,day,failure},signal)
  }
  platform(state:Bootstrap,days:number,hours:number,signal:AbortSignal,page:string) {
    return post<PlatformData>({action:'platform',...this.binding(state),days,hours,page},signal)
  }
  tokens(state:Bootstrap,period:TokenPeriod,signal:AbortSignal) {
    const filter=typeof period==='number'?{days:period}:{calendar:period}
    return post<TokenReport>({action:'tokens',...this.binding(state),...filter},signal)
  }
  read(state:Bootstrap,query:Query,signal:AbortSignal,view:'charts'|'failures') {
    return post<Data>({action:'read',...this.binding(state),query:{...query,view}},signal)
  }
}
