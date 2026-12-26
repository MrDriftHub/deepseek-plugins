import { AsyncLocalStorage } from 'node:async_hooks'
import { text } from '../collection/activity.js'

// Only the Host publishes activation ids. Keep the dispatch token in async
// context (never the request, Agent or transcript) so parallel starts cannot
// inherit a sibling's call id. A child can outlive its parent's current turn.
export function delegations(ctx,record,turns,tools,ownerOf) {
  const dispatch=new AsyncLocalStorage()
  const active=new Map()
  const replies=new WeakMap()
  ctx.effect?.(()=>()=>{dispatch.disable();active.clear()})
  ctx.on('tools/execute',(exec,next)=>dispatch.run(exec.token,next),{global:true,prepend:true})

  function log(run,ending) {
    const {owner,details}=run
    const reason=ending?.stopReason
    record({
      action:ending?'agent.subagent.end':'agent.subagent.start',source:'Agent',
      actorId:owner,actorType:'agent',targetType:'session',targetId:details.sessionId,
      outcome:!ending || reason==='completed' ? 'success' : 'failure',attributed:true,
      parentSpanId:details.delegationSpan,details:{...details,reason},
      requestData:ending ? undefined : run.request,
      responseData:ending ? {reason,output:text(ending.lastAssistantMessage)} : {runId:details.runId},
    })
  }

  ctx.on('subagent/start',info=>{
    const {id,runId,parentSessionId,provider,local}=info
    if (!id || !runId || !parentSessionId || id===parentSessionId || active.has(id)) return
    const call=tools.get(dispatch.getStore())
    const parent=call?.session.id===parentSessionId ? call : turns.get(parentSessionId)
    if (!parent || !parent.promptId || parent.owner!==ownerOf(parentSessionId)) return
    const {owner,promptId,session}=parent
    const rootSessionId=parent.branch?.rootSessionId ?? parentSessionId
    if (id===rootSessionId || ownerOf(rootSessionId)!==owner) return
    if (local) {
      const child=ctx.get('agents')?.get(id)?.session
      if (!child || child.header?.parentSession!==parentSessionId || child.header.origin!=='subagent' ||
        ctx.get('platform.sessionOwnership')?.accountOfToolSession?.(id)!==owner) return
    }
    const {name,description,prompt}=parent.delegation ?? {}
    const details={delegationSpan:call?.spanId,sessionId:id,parentSessionId,rootSessionId,promptId,parentCallId:parent.callId,
      runId,provider,local,agentName:name,depth:(parent.branch?.depth??0)+1}
    const run={owner,details}
    active.set(id,run)
    if (!replies.has(session)) replies.set(session,new Map())
    replies.get(session).set(id,{owner,promptId})
    log({...run,request:{name,description,prompt,provider}})
  },{global:true})

  ctx.on('subagent/end',info=>{
    const run=active.get(info.id)
    if (!run || run.details.runId!==info.runId || run.details.parentSessionId!==info.parentSessionId) return
    active.delete(info.id)
    // The Host releases the child's execution binding before emitting end.
    if (ownerOf(run.details.rootSessionId)===run.owner) log(run,info)
  },{global:true})

  return {
    current:()=>tools.get(dispatch.getStore()),
    branch(session,owner) {
      const run=active.get(session.id)
      if (run?.owner===owner && run.details.local && session.header?.parentSession===run.details.parentSessionId)
        return run.details
    },
    reply(session,source,live) {
      if (!['agent-message','subagent-settled'].includes(source?.kind)) return
      const pending=replies.get(session)
      const from=pending?.get(source.senderSessionId)
      if (from?.owner!==live.owner) return
      if (source.kind==='subagent-settled') pending.delete(source.senderSessionId)
      // A later explicit user prompt takes precedence over a late notification.
      if (!live.promptId) live.promptId=from.promptId
    },
  }
}
