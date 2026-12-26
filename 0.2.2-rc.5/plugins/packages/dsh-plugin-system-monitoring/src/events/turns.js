import { randomUUID } from 'node:crypto'
import { delegations } from './delegations.js'

// Follow committed inbox messages. A queued next-turn prompt must never
// replace the running prompt, even while a tool is still awaiting a result.
export function trackTurns(ctx,record) {
  const turns=new Map()
  const tools=new WeakMap()
  // The skill provider verifies its receipt asynchronously after tools/result.
  // Preserve only ids for that dispatch, not the Session or the tool payload.
  const receipts=new WeakMap()
  const ownerOf=id=>{
    const owners=ctx.get('platform.sessionOwnership')
    return owners?.accountOfSession?.(id) ?? owners?.accountOfToolSession?.(id)
  }
  const children=delegations(ctx,record,turns,tools,ownerOf)
  function forget(session) {
    if (turns.get(session.id)?.session===session) turns.delete(session.id)
  }
  ctx.on('session/disposed',forget,{global:true})
  ctx.on('session/event',(session,{type,data})=>{
    if (type==='turn/end') return forget(session)
    if (type==='turn/start') {
      const owner=ownerOf(session.id)
      if (owner) {
        const branch=children.branch(session,owner)
        turns.set(session.id,{session,owner,turn:data.turn,results:new Map(),branch,promptId:branch?.promptId})
      }
      return
    }
    const live=turns.get(session.id)
    if (!live || live.session!==session) return
    if (type==='step/start') live.step=data.step
    if (type==='user/message' && data.source?.kind==='skill-invocation')
      (live.invocations??=new Set()).add(data.id)
    if (type==='user/message' && !live.branch) {
      if (data.source?.kind==='user') live.promptId=data.source.rpcId
      else children.reply(session,data.source,live)
    }
  },{global:true})

  // The host's execution token is per dispatch, including nested/parallel
  // calls. It is transient, never a persistent or client-provided identifier.
  ctx.on('tools/pre-execute',(exec,next)=>{
    const session=exec.agent?.session
    const live=turns.get(session?.id)
    if (live && session===live.session && exec.token) {
      const delegation=exec.name==='subagent' ? exec.arguments : undefined
      tools.set(exec.token,{...live,spanId:randomUUID(),parentSpanId:live.modelSpan,callId:exec.callId,delegation})
    }
    return next()
  },{global:true,prepend:true})

  return function associate(input) {
    const {action,actorId,details,toolToken}=input
    const model=action==='agent.model' && details?.operation==='conversation'
    const tool=action==='agent.tool'
    const db=action.startsWith('database.') && input.source==='Tool'
    const plugin=(action.startsWith('rag.') && input.source==='Tool') || action==='skills.use'
    if (!model && !tool && !db && !plugin) return input
    const sessionId=details?.sessionId
    let live=model ? turns.get(sessionId) : tools.get(toolToken)
    if (plugin && details?.callId) live??=receipts.get(toolToken) ?? children.current()
    else if (plugin && action==='skills.use') {
      const active=turns.get(sessionId)
      if (active?.invocations?.has(input.requestData?.invocation)) live=active
    }
    // An unknown tool may settle before the policy/dispatch waterfall.
    // Resolve such failures only against the same live session and model call.
    if (!live && tool) {
      const active=turns.get(sessionId)
      if (active && active.session===input.toolSession && active.calls?.includes(details.callId))
        live={...active,callId:details.callId}
    }
    if (!live || live.owner!==actorId || live.session.id!==sessionId ||
        (!model && live.callId!==details?.callId)) return input
    if (model) {
      if (details.promptId && !live.branch) live.promptId=details.promptId
      live.calls=details.callIds
      live.modelSpan=input.eventId
    }
    if (db) live.showResult=live.showResult!==false && input.hideToolOutput===false
    const {promptId,turn,step}=live
    const record={...input,attributed:true,spanId:tool ? live.spanId : input.eventId,
      parentSpanId:model ? live.branch?.delegationSpan : tool ? live.parentSpanId : live.spanId,details:{...details,...live.branch,promptId,turn,step}}
    if (model && input.toolInputs?.length) {
      const results=input.toolInputs.map(r=>live.results.get(r.callId)===step-1
        ? r : {callId:r.callId,isError:r.isError,excluded:true})
      record.requestData={...input.requestData,toolResults:results}
    }
    if (tool) {
      if (!input.databaseResult || live.showResult===true) live.results.set(live.callId,step)
      else live.results.delete(live.callId)
      if (input.targetId==='skill' && toolToken) receipts.set(toolToken,{
        owner:actorId,session:{id:sessionId},callId:live.callId,branch:live.branch,promptId,turn,step,
      })
      tools.delete(toolToken)
      // Database tools can render protected columns into text/Markdown.
      // Only the producer knows whether all component queries were safe.
      if (input.databaseResult && live.showResult!==true) {
        record.responseData={...input.responseData,excluded:true}
      } else if (input.databaseResult) {
        record.requestData={...input.requestData,args:input.databaseResult.args}
        record.responseData={...input.responseData,content:input.databaseResult.content}
      }
    }
    return record
  }
}
