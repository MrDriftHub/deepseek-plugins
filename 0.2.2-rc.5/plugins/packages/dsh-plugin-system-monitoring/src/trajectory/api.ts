export type Thread={
  id:string; title:string; displayName:string; username:string; accountId:string; ordinary:boolean
  created:number; updated:number; count:number; match?:string; position?:number
}
export type Entry={
  seq:number; time:number; type:string; label:string; turn?:number; step?:number; result?:string; text?:string
  model?:string; tool?:string; callId?:string
  usage?:{input?:number;output?:number;cacheRead?:number;cacheWrite?:number}
}
export type Page<T>={rows:T[];count:number}
export type Paging={offset:number;pageSize:number}
export type ListQuery=Paging & {search:string}

async function request(key:string,body:object,signal:AbortSignal) {
  const response=await fetch('/api/monitoring/trajectory',{method:'POST',credentials:'same-origin',cache:'no-store',
    redirect:'error',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,key})})
  if (!response.ok || response.headers.get('content-type')?.split(';')[0]!=='application/json')
    throw new Error('Trajectory request failed')
  return response
}

export async function list(key:string,query:ListQuery,signal:AbortSignal):Promise<Page<Thread>> {
  return (await request(key,{action:'list',...query},signal)).json()
}

export async function read(key:string,id:string,query:Paging,signal:AbortSignal):Promise<Page<Entry>> {
  return (await request(key,{action:'read',view:'trajectory',id,...query},signal)).json()
}

export async function download(key:string,id:string,signal:AbortSignal) {
  const response=await request(key,{action:'export',id},signal)
  if (!response.headers.get('content-disposition')?.startsWith('attachment;')) throw new Error('Missing attachment')
  const blob=await response.blob()
  if (signal.aborted) return
  const link=document.createElement('a')
  link.download='chat-trajectory-'+id.replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,64)+'.json'
  link.href=URL.createObjectURL(blob)
  try {
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    window.setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
}
