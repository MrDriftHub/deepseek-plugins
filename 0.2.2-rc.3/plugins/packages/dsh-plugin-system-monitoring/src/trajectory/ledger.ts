import type { Entry } from './api'

export const kinds = {user:'用户',message:'助手',context:'上下文',system:'系统',compacted:'已压缩',tool:'工具',subtool:'子工具'}
export type TraceRow = {
  id:number; kind:keyof typeof kinds; turn:number|undefined; step?:number
  entry:Entry; reply?:Entry; start:number; end:number; failed:boolean; preview:string
}
export const isCall=(row:TraceRow)=>row.kind==='tool'||row.kind==='subtool'
export const contains=(row:TraceRow,seq?:number)=>seq!==undefined && (row.id===seq || row.reply?.seq===seq)
export const summary=(text?:string)=>text?.replace(/\s+/g,' ').trim() || ''

// The projection can contain placeholder tokens in place of JSON values.
// Extract only a recognizable primary argument for the compact row. Keep
// the complete, redacted input available for searching and inspection.
function description(entry:Entry) {
  if (!entry.tool || !entry.text || entry.result) return summary(entry.text)
  const main = entry.text.match(/^  "(?:target|path|file_path|filePath|query|pattern|command|url|code)": "((?:[^"\\]|\\.)*)"/m)
  return main ? summary(main[1]) : summary(entry.text)
}

// Rebuild from the ordered, redacted window after prepending history. Results
// may be on a different page, or finish out of order within a parallel step.
export function buildLedger(events:Entry[]):TraceRow[] {
  const rows:TraceRow[]=[]
  const pending=new Map<string,TraceRow>()
  let turn:number|undefined, step:number|undefined, started:number|undefined
  let model:string|undefined
  for (const e of events) {
    const {type, time}=e
    if (type==='turn/start') {
      turn=e.turn
      step=started=undefined
      pending.clear()
      continue
    }
    if (e.turn!==undefined) turn=e.turn
    if (e.step!==undefined) step=e.step
    if (type==='model/selection' || type==='request/header') {
      model=e.model || model
      if(type==='request/header') started=time
      continue
    }
    if (type==='step/start') { started=time; continue }
    if (type==='step/end') { started=step=undefined; continue }
    if (type==='turn/end') {
      turn=step=started=undefined
      pending.clear()
      if (!e.text && (!e.result||e.result==='完成')) continue
    }
    let kind:TraceRow['kind']
    switch (type) {
      case 'user/message': kind=e.label==='注入上下文'?'context':'user'; break
      case 'assistant/message': case 'assistant/attempt': kind='message'; break
      case 'tool/call': case 'tool/result': kind='tool'; break
      case 'tool/ptc-dispatch-start': case 'tool/ptc-dispatch': kind='subtool'; break
      case 'system/message': case 'turn/end': case 'llm/retry': kind='system'; break
      case 'developer/message': case 'request/context': kind='context'; break
      case 'compaction/summary': kind='compacted'; break
      default: continue
    }
    const key=e.callId && kind+'|'+e.callId
    if (key && (type==='tool/result' || type==='tool/ptc-dispatch')) {
      const call=pending.get(key)
      if (call) {
        call.reply=e
        call.end=Math.max(time,call.start)
        call.failed=e.result==='失败'
        pending.delete(key)
        continue
      }
    }
    const entry=kind==='message' && model && !e.model?{...e,model}:e
    const row:TraceRow={
      id:e.seq,kind,entry,turn:e.turn??turn,step:e.step??step,
      preview:[entry.tool,description(entry)].filter(Boolean).join('  ') || e.result || entry.model || e.label,
      start:kind==='message' && started!==undefined?Math.min(started,time):time,
      end:time,failed:e.result==='失败',
    }
    if (key && (type==='tool/call' || type==='tool/ptc-dispatch-start')) pending.set(key,row)
    rows.push(row)
  }
  return rows
}

export function matches(row:TraceRow,term:string) {
  return [kinds[row.kind],row.preview,row.entry.text,row.entry.result,row.entry.model,row.entry.callId,row.reply?.text,row.reply?.result]
    .some(value=>value?.toLowerCase().includes(term))
}
