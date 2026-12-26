import { positions, rawLimit, maxRawFields, structured } from '../../inspect.js'
import { protectRaw } from '../../raw.js'
import { diagnosticExcerpt, sanitizeExcerpt } from '../../evidence.js'

// Browser reports are untrusted. Resolve names and literals from the bound rule
// revision, constrain sources to their actual positions and redact a second time.
function webField({source,path,position,original},route) {
  if (position===0) {
    const input=route!=='dsh-db/query'
    return (!original || input) && source===(input?'用户输入':'请求字段') &&
      (path==='request' || path.startsWith('request.') || path.startsWith('request['))
  }
  return !original && source===positions[position] &&
    ((position===3 && path==='error') || (position===4 && /^response(?:$|\.|\[)/.test(path)))
}

export function details(event,rules,record) {
  const {scan}=event
  if (!scan.evidence) return null
  const items=[]
  for (const entry of scan.evidence) {
    if (event.scope==='web' && !webField(entry,event.path)) continue
    const {source,path,word,before,after,original}=entry
    const position=positions[entry.position]
    if (entry.group===-1 && word===-1) {
      if (!record || !event.category || source!=='错误信息' || path!=='error' || before!=='' || !after) continue
      const context=diagnosticExcerpt(after)
      if (context) items.push({group:'',phrase:'',source,path,position,...context})
      continue
    }
    const group=rules[entry.group],phrase=group?.words[word]
    if (!phrase || !group.enabled || !group.scope.includes(position) ||
        !scan.hits.includes(entry.group) || !scan.matches.includes(entry.position)) continue
    const part=source==='系统提示' || path.includes('.*') || original ? null : sanitizeExcerpt(before,phrase,after)
    items.push({group:group.name,phrase,source,path,position,...part,...(original && {original:true})})
  }
  return {items,limited:!!(scan.limited || scan.evidenceLimited)}
}

// Keep one bounded copy per field, separate from public summaries. For a
// replacement only the text that was actually sent can enter the payload.
export function rawFields(event,detail,record,rules) {
  const {scan,category}=event
  if (!detail || !scan.raw?.length || (category && !record)) return null
  const raw=[], paths=new Set()
  let remaining=rawLimit
  for (const entry of scan.raw) {
    const {path,source}=entry
    if (paths.has(path) || path.includes('.*') || source==='系统提示') continue
    if (event.scope==='web' && !webField(entry,event.path)) continue
    if (event.scope==='web' && entry.position===0 &&
        !(event.path==='dsh-db/query' ? path==='request.sql' :
          /^request\.(?:(?:action\.)?content\[\d+\]\.text|prompt|text)(?:$|\.|\[)/.test(path))) continue
    // Also enforce this for failures and older clients reporting extra fields.
    if (structured(entry.text)) continue
    const text=protectRaw(entry.text)
    if (!text || text.length>remaining) continue
    const position=positions[entry.position]
    const error=category && position==='错误信息' && source==='错误信息' && path==='error'
    if (!error && !detail.items.some(item=>{
      if (!item.phrase || item.source!==source || item.path!==path || item.position!==position) return false
      if (!item.original) return text.includes(item.phrase)
      if (event.scope!=='web' || !/^request(?:\.action)?\.content\[\d+\]\.text$/.test(path)) return false
      const rule=rules.find(g=>g.name===item.group)
      return rule?.replacements?.some(r=>r.phrase===item.phrase && r.replacement && text.includes(r.replacement))
    })) continue
    raw.push({path,source,position,text,...(entry.truncated && {truncated:true})})
    remaining-=text.length
    paths.add(path)
    if (raw.length===maxRawFields) break
  }
  return raw.length ? {raw} : null
}
