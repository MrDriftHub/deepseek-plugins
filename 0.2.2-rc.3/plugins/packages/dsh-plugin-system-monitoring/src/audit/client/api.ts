export type Query = {category:string;result:string;actorType:string;days:number;relatedSession?:string;search:string;offset:number;pageSize:number}
export interface Entry {
  id:string
  at:number
  requestId:string
  traceId?:string
  eventId?:string
  endReason?:string
  operationId?:string
  attempt?:number
  causeId?:string
  spanId?:string
  parentSpanId?:string
  category:string
  action:string
  label:string
  outcome:string
  actorType?:string
  actorId:string
  actorName?:string
  targetId?:string
  targetType?:string
  targetName?:string
  source:string
  ip?:string
  method?:string
  path?:string
  details?:Record<string,unknown>
  evidence?:Partial<Record<'sql'|'request'|'response'|'before'|'after',{
    text:string;bytes?:number;truncated?:boolean;redacted?:boolean
  }>>
  error?:{name:string;code?:string;position?:number;message?:string;frames?:string[]}
}
export type Page = {rows:Entry[];count:number}
export type Download = 'download'|'error'|'export'|'traceDownload'

async function request(key:string, body:object, signal:AbortSignal) {
  const reply=await fetch('/api/monitoring/audit',{
    method:'POST',credentials:'same-origin',cache:'no-store',signal,redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,key}),
  })
  if (!reply.ok) throw new Error('Audit request failed')
  return reply
}

export async function list(key:string,query:Query,signal:AbortSignal):Promise<Page> {
  return (await request(key,{action:'list',...query},signal)).json()
}

export async function detail(key:string,id:string,signal:AbortSignal):Promise<Entry> {
  return (await request(key,{action:'detail',id},signal)).json()
}

export async function trace(key:string,id:string,signal:AbortSignal):Promise<{rows:Entry[]}> {
  return (await request(key,{action:'trace',id},signal)).json()
}

export async function download(key:string,action:Download,id:string|undefined,signal:AbortSignal) {
  const response=await request(key,{action,id},signal)
  const type = action==='export' || action==='traceDownload' ? 'application/x-ndjson':'application/json'
  if (response.headers.get('content-type')?.split(';')[0]!==type) throw new Error('Unexpected download type')
  const blob=await response.blob()
  if (signal.aborted) return
  const link=document.createElement('a')
  link.download=action==='traceDownload'?'audit-trace-'+id+'.ndjson':action==='export'?'audit.ndjson':'audit-'+id+(action==='error'?'-error':'')+'.json'
  link.href=URL.createObjectURL(blob)
  try {
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    window.setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
}
