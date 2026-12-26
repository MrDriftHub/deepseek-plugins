import { AsyncLocalStorage } from 'node:async_hooks'
import { channel } from 'node:diagnostics_channel'
import { classifyPage, inspector } from '../inspect.js'
import { collectBlock, modelActivity, toolActivity } from './activity.js'
import { modelRequest, toolRequest } from '../request.js'

// Resolve the optional service on each use so a reloaded account bundle cannot
// leave a stale session grant attached to long-lived monitoring hooks.
export function sessionOwnership(ctx) {
  return ctx.get('platform.sessionOwnership')
}

function ownerOf(ctx, sessionId) {
  if (!sessionId) return
  const owners = sessionOwnership(ctx)
  return owners?.accountOfSession?.(sessionId) ?? owners?.accountOfToolSession?.(sessionId)
}

function safeName(value) {
  return typeof value === 'string' && /^[\w.:\-\/]{1,96}$/.test(value) ? value : '其他'
}
function codeOf(value) {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(value) ? value : ''
}
function guard(action) {
  // A diagnostics_channel subscriber must never raise an uncaught exception.
  try { return action() } catch {}
}

function tokenUsage({inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens,totalTokens}) {
  // DSH inputTokens excludes cached input. Reasoning is already part of outputTokens.
  const read = cacheReadTokens === undefined ? 0 : cacheReadTokens
  const write = cacheWriteTokens === undefined ? 0 : cacheWriteTokens
  if (![inputTokens,outputTokens,read,write].every(n => Number.isSafeInteger(n) && n >= 0)) return
  const known = inputTokens + read + write + outputTokens
  const total = totalTokens === undefined ? known : totalTokens
  if (!Number.isSafeInteger(total) || total < known) return
  if (cacheReadTokens !== undefined && cacheWriteTokens !== undefined && total !== known) return
  // Omitted counters are unknown. Preserve explicit zeroes and keep the
  // aggregate input inclusive of reads and writes, even for partial reports.
  return {input:total-outputTokens,output:outputTokens,
    ...(cacheReadTokens!==undefined && {cacheRead:read}),
    ...(cacheWriteTokens!==undefined && {cacheWrite:write})}
}

// Read-only Undici notifications, bound to the adapter iteration. No fetch replacement,
// response cloning, request replay or changes to adapter inputs on the server.
export function observeHttp(context) {
  const active = new WeakMap()
  const release = []
  function listen(event, callback) {
    const ch = channel('undici:request:' + event)
    const handler = data => guard(() => callback(data))
    ch.subscribe(handler)
    release.push(() => ch.unsubscribe(handler))
  }
  listen('create', ({request}) => {
    const trace = context.getStore()
    if (!trace || request.method !== 'POST' ||
      !/\/(?:messages|chat\/completions|responses|generateContent)\/?$/.test(request.path.split('?')[0])) return
    const http = trace.http = {prefix:'', mime:'', status:0, bytes:request.contentLength ?? null}
    active.set(request,http)
  })
  listen('headers', ({request,response}) => {
    const http = active.get(request)
    if (!http) return
    http.status = response.statusCode
    for (let i=0; i<response.headers.length; i+=2) {
      const key = String(response.headers[i]).toLowerCase()
      if (key === 'content-type') {
        const mime = String(response.headers[i+1]).split(';')[0].trim().toLowerCase()
        http.mime = ['text/html','application/xhtml+xml','text/event-stream','application/json','text/plain'].includes(mime)
          ? mime : '其他'
      }
      if (key === 'content-encoding') http.encoded = true
    }
  })
  listen('bodyChunkReceived', ({request,chunk}) => {
    const http = active.get(request)
    if (http && !http.encoded && http.prefix.length < 8192) {
      http.prefix += Buffer.from(chunk.subarray(0,8192-http.prefix.length)).toString('utf8')
    }
  })
  return () => { for (const dispose of release) dispose() }
}

function inspectInput(scan, options) {
  // Title and compaction calls can pack a whole transcript into one user block.
  if (options.purpose) return
  // Keep history in content statistics, without recording it as a fresh hit.
  // Tool inputs and results are captured at tools/result on their own call.
  let current=true
  for (let i=options.messages.length-1; i>=0; i--) {
    const message = options.messages[i]
    const user=message.role==='user' && (!message.source || message.source.kind==='user')
    const fresh=current && user
    if (user || message.role==='assistant' || message.role==='tool') current=false
    let j = 0
    for (const part of message.content) {
      const path = 'messages['+i+'].content['+(j++)+']'
      if (part.type === 'tool-call') {
        let input = part.arguments
        try { input = JSON.parse(input) } catch {}
        scan.inspect(input, '工具参数',path+'.arguments',0,part.name,true)
      } else if (part.type === 'text') {
        const role = message.role
        const source = role === 'tool' ? '工具结果' : role === 'system' ? '系统提示' :
          fresh ? '用户输入' : '历史消息'
        scan.inspect(part.text,source,path+'.text',0,'',!fresh)
      }
    }
  }
  if (options.system) scan.inspect(options.system,'系统提示','system',0,'',true)
}

function modelSample(trace, options, failure, input, {category,code}) {
  const {settings, scan, http} = trace
  if (!scan || input.cancelled) return
  const {status=0,page}=input
  const response=input.responseData.text?.slice(0,32768)
  // Prefer a structured provider error over its JSON envelope, without
  // persisting either the full response or transport headers.
  if (status>=400 && http?.mime==='application/json' && http.prefix) {
    try {
      const body=JSON.parse(http.prefix)
      scan.error(body?.error?.message ?? body?.message ?? body?.error)
    } catch { /* A truncated response can still have an adapter error. */ }
  }
  scan.error(failure?.message)
  const prefix=page || !response
  if (!options.purpose) scan.response(prefix ? http?.prefix ?? '' : response,prefix ? http?.prefix.length>=8192 : response.length>=32768)
  return {
    scope:'model', session:options.sessionId, name:safeName(options.model), at:Date.now(), ms:input.details.durationMs,
    bytes:http?.bytes ?? null, category, status, code, page, mime:http?.mime,
    scan:scan.result(true,!!category && settings.value.record,true),
    ...(category && settings.value.record && {request:guard(()=>modelRequest(options))}),
    ...(trace.usage && {usage:trace.usage}),
  }
}

export function observe(ctx, store, submit) {
  const context = new AsyncLocalStorage()
  const times = new WeakMap()
  const options = {global:true,prepend:true}
  ctx.effect(() => {
    const release = observeHttp(context)
    return () => { release(); context.disable() }
  }, 'request diagnostics: scoped model response metadata')

  ctx.on('llm/stream',async function* (request,next) {
    const trace = guard(() => {
      const owner = ownerOf(ctx,request.sessionId)
      if (!owner || !store.db) return
      const settings = store.get()
      const scan = settings.value.model ? inspector(settings.value.rules,settings.value.length) : undefined
      if (scan) inspectInput(scan,request)
      return {owner,settings,scan,start:Date.now(),bytes:0}
    })
    const endModel = guard(() => store.beginModel?.())
    if (!trace && !endModel) { yield* next(); return }
    let failure, iterator, finished = false, done = false, cancelled = false
    try {
      iterator = context.run(trace,() => next()[Symbol.asyncIterator]())
      while (true) {
        const step = await context.run(trace,() => iterator.next())
        if (step.done) { done = true; break }
        const chunk = step.value
        if (chunk.type === 'finish') {
          finished = true
          if (trace) trace.finish=chunk.reason.kind
          if (chunk.reason.kind === 'error') failure = chunk.reason.failure
          cancelled = chunk.reason.kind === 'aborted'
        } else if (trace && chunk.type === 'usage') {
          // Match the DSH assembler: usage chunks are snapshots, not deltas.
          trace.usage = guard(() => tokenUsage(chunk.usage))
        } else if (trace) {
          guard(()=>collectBlock(trace,chunk))
        }
        yield chunk
      }
    } catch (error) {
      failure = error?.failure ?? error
      throw error
    } finally {
      try {
        const completed = !cancelled && !request.signal?.aborted && (done || finished || !!failure)
        guard(() => endModel?.(completed))
        if (trace && guard(()=>ownerOf(ctx,request.sessionId)) === trace.owner) {
          guard(()=>{
            const input=modelActivity(trace,request,failure,!completed)
            input.page=trace.settings.value.check ? classifyPage(trace.http?.mime,trace.http?.prefix ?? '') : ''
            if (input.page) input.outcome='failure'
            submit(input,{settings:trace.settings,build:decision=>modelSample(trace,request,failure,input,decision)})
          })
        }
      } finally {
        if (iterator && !done) await iterator.return?.()
      }
    }
  },options)

  ctx.on('tools/execute',(exec,next) => {
    guard(() => times.set(exec.token,Date.now()))
    return next()
  },options)
  ctx.on('tools/result',(exec,result) => {
    guard(() => {
      const session = exec.agent?.session?.id ?? exec.agent?.id
      const owner = ownerOf(ctx,session)
      if (!owner || !store.db) return
      const settings = store.get(), cfg = settings.value
      const start = times.get(exec.token)
      times.delete(exec.token)
      // chart_image returns a discriminated value even on rendering failures.
      const chart=exec.name==='chart_image' && result.value?.ok===false && result.value.error
      const error=result.error ?? chart
      const code=codeOf(error?.info?.code ?? error?.code)
      const input=toolActivity(exec,chart ? {...result,isError:true,error} : result,owner,session,start,code)
      submit(input,{settings,build:({category})=>{
        if (!cfg.tools) return
        const scan = inspector(cfg.rules,cfg.length)
        scan.inspect(exec.arguments,'工具参数','arguments',1,exec.name)
        if (result.isError || chart) scan.error(error?.message ?? error?.info?.message ?? error)
        else scan.inspect(result.value,'工具结果','result',2)
        scan.inspect(result.content,'工具结果','content',2)
        return {
          scope:'tools', session, name:safeName(exec.name), at:Date.now(),
          ms:input.details.durationMs ?? null,
          bytes: Buffer.byteLength(JSON.stringify(exec.arguments ?? {})), scan:scan.result(true,!!category && cfg.record,true),
          ...(!!category && cfg.record && {request:guard(()=>toolRequest(exec.arguments))}),
        }
      }})
    })
  },{global:true})
}
