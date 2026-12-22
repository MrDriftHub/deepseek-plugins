// Capture the business input for this step. Never copy the adapter request:
// it also contains system prompts, previous turns and provider replay state.
export function text(content) {
  if (typeof content==='string') return content
  if (!Array.isArray(content)) return
  return content.filter(p=>p?.type==='text' && typeof p.text==='string').map(p=>p.text)
}

function currentInput({messages,purpose}) {
  if (purpose || !Array.isArray(messages)) return {}
  const results=[],users=[]
  for (let i=messages.length-1;i>=0;i--) {
    const m=messages[i]
    if (m.role==='assistant') break
    if (m.role==='tool' && m.source?.callId)
      results.push({callId:m.source.callId,isError:m.isError,content:text(m.content)})
    if (m.role==='user' && ['agent-message','subagent-settled'].includes(m.source?.kind))
      users.push({role:m.source.kind,senderSessionId:m.source.senderSessionId,content:text(m.content)})
    if (m.role==='user' && (!m.source || m.source.kind==='user'))
      users.push({role:'user',promptId:m.source?.rpcId,content:text(m.content)})
  }
  const callIds=results.length ? results.reverse().map(r=>r.callId) : undefined
  const input=users[0] ?? (callIds && {role:'tool'})
  if (callIds) input.callIds=callIds
  if (users.length>1) input.messages=users.slice(1).reverse()
  return {input,results}
}

const databaseTool=name=>/^db_(?:query|chart|schema|connections)$/.test(name)

// A completed block supersedes any partial deltas at its index. A canceled
// stream can contain only deltas. Keep these independently of metrics limits.
export function collectBlock(trace,chunk) {
  if (chunk.type==='block-end' && chunk.block?.type==='tool-call') {
    const {name,id:callId,arguments:args}=chunk.block
    const call={name,callId}
    // Database arguments go through the tool's column/credential policy first.
    if (!databaseTool(name)) call.arguments=args
    const calls=trace.calls??=[]
    calls.push(call)
    return
  }
  const final=chunk.type==='block-end' && chunk.block?.type==='text'
  const start=chunk.type==='block-start' && chunk.blockType==='text'
  if (!start && !final && chunk.type!=='text-delta') return
  const index=chunk.index??0
  const blocks=trace.blocks??=new Map()
  const last=blocks.get(index)
  if (last?.final || (last && start)) return
  const value=start ? '' : final ? chunk.block.text : chunk.text
  if (final && last) trace.bytes-=last.bytes
  const bytes=Buffer.byteLength(value)
  trace.bytes+=bytes
  blocks.set(index,{final,text:final ? value : (last?.text??'')+value,bytes:final ? bytes : (last?.bytes??0)+bytes})
}

export function modelActivity(trace,options,failure,aborted) {
  const {model,provider,sessionId,maxTokens,temperature,reasoningEffort,purpose}=options
  const {owner,start,http,usage,finish,calls}=trace
  const status=http?.status || failure?.status
  const reason=aborted ? 'aborted' : finish || (failure ? 'error' : 'interrupted')
  const outcome=failure || aborted || !finish || finish==='error' || status>=400 ? 'failure' : 'success'
  const {input,results}=currentInput(options)
  const response=Array.from(trace.blocks??[]).sort(([a],[b])=>a-b).map(([,b])=>b.text).join('')
  const durationMs=Date.now()-start
  return {
    action:'agent.model',actorId:owner,actorType:'agent',source:'LLM',targetType:'model',targetId:model,
    status,outcome,cancelled:aborted,code:failure?.code || (reason==='interrupted' ? 'STREAM_INTERRUPTED' : undefined),error:failure?.message,details:{sessionId,durationMs,reason,code:failure?.code,
      promptId:input?.promptId,inputCallIds:input?.callIds,callIds:calls?.map(c=>c.callId),operation:purpose || 'conversation',requestBytes:http?.bytes,responseBytes:trace.bytes},
    requestData:{model,provider,purpose,temperature,maxTokens,reasoningEffort,input},
    toolInputs:results,
    responseData:{status,reason,usage,calls:purpose ? undefined : calls,text:purpose ? undefined : response,code:failure?.code,message:failure?.message},
  }
}

export function toolActivity(exec,result,owner,sessionId,start,code) {
  const database=databaseTool(exec.name)
  const durationMs=start===undefined ? undefined : Date.now()-start
  const outcome=!result.isError ? 'success' : /DENIED|FORBIDDEN/.test(code) ? 'deny' : 'failure'
  const content=text(result.content)
  return {
    action:'agent.tool',actorId:owner,actorType:'agent',source:'Tool',targetType:'tool',targetId:exec.name,
    outcome,details:{sessionId,callId:exec.callId,rootCallId:exec.rootCallId,durationMs,code},
    toolToken:exec.token,toolSession:exec.agent?.session,databaseResult:database ? {args:exec.arguments,content} : undefined,
    requestData:{tool:exec.name,callId:exec.callId,rootCallId:exec.rootCallId,args:database?undefined:exec.arguments},
    responseData:{outcome,code:code||undefined,content:database?undefined:content,value:database?undefined:result.value},
    error:result.isError ? result.error?.message || code || 'ToolError' : undefined,
  }
}
