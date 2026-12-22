import {randomUUID} from 'node:crypto'

// An agent attempt and its terminal session record must agree. A retry
// scheduled by the provider, or a successful answer in a later step, proves
// neither execution nor recovery.
export function recoveryTracker(ctx,store) {
  const models=new Map()
  const operations=new Map()
  function update(owner,causeId,recovery) {
    if (!causeId || !store.db?.recover || store.closed) return
    void store.enqueue(()=>store.db?.recover({owner,causeId,at:Date.now(),recovery}))
      .catch(()=>{store.metrics.failed++})
  }
  function forget(session) {
    const state=models.get(session?.id)
    if (!state || state.session!==session) return
    if (state?.retrying) update(state.owner,state.cause,'failed')
    models.delete(session.id)
  }
  ctx.on('session/disposed',forget,{global:true})
  ctx.on('session/event',(session,{type,data,seq})=>{
    const state=models.get(session.id)
    if (!state || state.session!==session) return
    if (type==='turn/end' || type==='step/start' || type==='turn/start') return forget(session)
    if (!data || state.turn!==data.turn || state.step!==data.step) return
    if (type==='llm/retry') state.wait={id:data.retryId,n:data.retry}
    if (type==='llm/retry-started' && state.wait && state.wait.id===data.retryId && state.wait?.n===data.retry)
      state.wait.started=true
    if (type==='assistant/message' && !data.interrupted && seq!=null) state.settled=seq
  },{global:true})
  ctx.on('agent/assistant-stream',({agent,frame})=>{
    const session=agent?.session
    if (!session || !frame?.attemptId || !['start','end'].includes(frame.type)) return
    const prior=models.get(session.id)
    if (frame.type==='start') {
      const retry=prior?.session===session && prior.turn===frame.turn && prior.step===frame.step &&
        prior.retryApproved && prior.attemptId!==frame.attemptId
      if (!retry && prior) forget(prior.session)
      models.set(session.id,{session,attemptId:frame.attemptId,turn:frame.turn,step:frame.step,
        operationId:retry?prior.operationId:randomUUID(),attempt:retry?prior.attempt+1:1,
        owner:retry?prior.owner:undefined,cause:retry?prior.cause:undefined,retrying:retry})
    } else if (prior?.session===session && prior.attemptId===frame.attemptId) {
      const end=frame.outcome
      prior.closed=true
      if (prior.retrying && prior.success && end?.kind==='committed' && end.eventType==='assistant/message' &&
          end.seq!=null && end.seq===prior.settled) {
        update(prior.owner,prior.cause,'recovered')
        models.delete(session.id)
      }
    }
  },{global:true})
  ctx.on('agent/request-error',async({agent,turn,step,signal},next)=>{
    const state=models.get(agent?.session?.id)
    const result=await next()
    if (state && state.session===agent.session && state.turn===turn && state.step===step &&
        state.closed && state.cause && models.get(agent.session.id)===state && !signal?.aborted &&
        result?.kind==='retry' && (!state.wait || state.wait.started)) {
      state.retrying=true
      state.retryApproved=true
      update(state.owner,state.cause,'retrying')
    }
    return result
  },{global:true,prepend:true})
  ctx.effect(()=>()=>{models.clear();operations.clear()})
  return function associate(input,links,owner,decision) {
    const {sessionId,operation,turn,step,reason}=input.details??{}
    if (input.action==='agent.model' && operation==='conversation') {
      const state=models.get(sessionId)
      if (!state || state.turn!==turn || state.step!==step || state.closed || state.observed ||
          state.owner && state.owner!==owner) return
      state.observed=true
      state.owner=owner
      links.operationId=state.operationId
      links.attempt=state.attempt
      if (decision.category) {
        state.cause??=links.causeId
        links.causeId=state.cause
      }
      state.success=decision.endReason==='success' && !['max-tokens','length'].includes(reason)
      return
    }
    // Only the producer that performed an operation can attest to retrying it.
    const {operationId,attempt}=input
    if (typeof operationId!=='string' || !/^[\w-]{1,100}$/.test(operationId) ||
        !Number.isSafeInteger(attempt) || attempt<1) return
    Object.assign(links,{operationId,attempt})
    const key=JSON.stringify([owner,input.action,operationId])
    const prior=operations.get(key)
    if (attempt===1 && decision.category && !prior) {
      if (operations.size>=4096) operations.delete(operations.keys().next().value)
      operations.set(key,{attempt,cause:links.causeId})
    } else if (input.automaticRetry===true && prior && prior.attempt+1===attempt) {
      prior.attempt=attempt
      if (decision.category) links.causeId=prior.cause
      const success=decision.endReason==='success'
      update(owner,prior.cause,success?'recovered':'failed')
      if (success) operations.delete(key)
    }
  }
}
