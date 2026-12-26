import {randomUUID} from 'node:crypto'

// Dispatch tokens never leave this process. The same callId may be reused by a
// sibling agent or a later turn, so it cannot stand in for a tool invocation.
export function correlation() {
  const tools=new WeakMap(), requests=new WeakMap(), thrown=new WeakMap()
  const events=new WeakMap()
  function identify(input) {
    if (!events.has(input)) events.set(input,
      typeof input.eventId==='string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input.eventId)
        ? input.eventId.toLowerCase() : randomUUID())
    return events.get(input)
  }
  function relate(input,data,decision,req) {
    const {action,toolToken:token,error}=input
    const owner=data.actorId
    const eventId=identify(input)
    const spanId=input.spanId || eventId
    const links={eventId,spanId,parentSpanId:input.parentSpanId,requestId:data.requestId,
      traceId:data.traceId,runId:data.details?.runId,endReason:decision.endReason}
    const failed=!!decision.category
    let causeId=input.causeId
    if (token && (typeof token==='symbol' && Symbol.keyFor(token)===undefined || typeof token==='object')) {
      const prior=tools.get(token)
      if (action==='agent.tool') {
        if (failed && prior?.owner===owner && prior.count===1) causeId=prior.causeId
        tools.delete(token)
      } else if (failed) {
        if (!prior || prior.causeId!==eventId || prior.owner!==owner)
          tools.set(token,{owner,causeId:eventId,count:(prior?.count??0)+1})
      }
    }
    if (failed && error instanceof Error) {
      const prior=thrown.get(error)
      if (prior?.owner===owner && prior.requestId===data.requestId) causeId=prior.causeId
      else thrown.set(error,{owner,requestId:data.requestId,causeId:causeId||eventId})
    }
    if (failed && req && action!=='database.persistence.read') {
      const parent=requests.get(req)
      // Only the terminal HTTP observation can inherit a request failure.
      // Two distinct business errors in one HTTP request stay independent.
      if (action==='server.http.error' || action==='server.http.invalid') {
        if (parent?.owner===owner && !parent.multiple && (!parent.status || parent.status===input.status))
          causeId=parent.causeId
      } else if (action==='server.request.error' || !action.startsWith('server.')) {
        const id=causeId||eventId
        requests.set(req,{owner,status:input.status,causeId:id,multiple:!!parent && (parent.multiple || parent.causeId!==id)})
      }
    }
    if (failed) links.causeId=causeId || eventId
    return links
  }
  return {identify,relate}
}
