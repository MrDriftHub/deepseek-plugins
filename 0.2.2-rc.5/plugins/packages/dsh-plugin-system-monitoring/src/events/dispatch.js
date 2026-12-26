import { origins } from '../exceptions/taxonomy.js'

// The private diagnostic builder is lazy and only receives the normalized
// verdict. It never crosses the public service or enters the audit payload.
export function project(store, decision, links, owner, input, sample) {
  if (!store.record || !store.get) return
  const {origin,category,severity,endReason,code}=decision
  if (endReason==='cancelled') return
  const settings=sample?.settings ?? store.get()
  let observation
  if (sample) {
    observation=sample.build(decision)
    if (!observation) return
  } else {
    if (!category || ['model','tools','web'].includes(origin)) return
    observation={scope:origin, name:input.action, status:input.status, at:input.at ?? Date.now(),
      ms:input.durationMs ?? input.details?.durationMs ?? null, session:input.details?.sessionId,
      scan:{hits:[],matches:[],kinds:[],sources:[],limited:false}}
  }
  return store.record(owner,settings,{...observation,...links,origin,category,severity,endReason,code,
    flow:origins[origin],recovery:category ? 'unknown' : undefined})
}
