import { protectAuditText, protectRaw } from '../../raw.js'

// Producers project business fields before calling record(). Never walk an
// HTTP envelope, an auth session, replay state or a model adapter request.
const credential=/password|passwd|passphrase|secret|authorization|authentication|cookie|credential|(?:access|private|api|signing|client|auth|session|ssh).?key|(?:^|[._-])(?:pass|pwd|auth|sid|psk|signature|key)$|token$|^(?:session|sessionId|headers?|env|base64|attachments?|reasoning|systemPrompt|__proto__|constructor|prototype)$|密码|密钥|口令|令牌|凭据|验证码/i
const secretSql=/\b(?:identified\s+by|password|passwd|pg_authid|pg_shadow|credential|secret|token|pwd)\b|(?:password|passwd|access_token|refresh_token|private_key|api_key|client_secret)|:\/\/[^/\s]*@/i
const hidden='[已隐藏]'
const limit=65536

// Only diagnostics and administration use the short snapshot budget. Untrusted objects must not get to run
// accessors/toJSON during the background write or inject invalid JSONB text.
function snapshot(value, truncated=false, full=false) {
  const budget=full ? Infinity : limit
  const ancestors=new WeakSet()
  let nodes=full ? Infinity : 1024, remaining=budget, redacted=false
  const structured=typeof value!=='string'
  function hide() { redacted=true; remaining-=hidden.length+2; return hidden }
  function clean(item,depth) {
    if (--nodes<0 || depth>(full ? 128 : 10) || remaining<=0) { truncated=true; return }
    if (item===null || typeof item==='boolean' || Number.isFinite(item)) {
      remaining-=String(item).length
      return item
    }
    if (typeof item==='bigint') item=String(item)
    if (typeof item==='string') {
      const input=(full ? item : item.slice(0,limit*2)).toWellFormed().replaceAll('\0','�')
      const safe=full ? protectAuditText(input) : protectRaw(input)
      if (safe===null) return hide()
      if (safe!==input) redacted=true
      if (item.length>input.length || safe.length>remaining) truncated=true
      if (full) return safe
      let text=safe.slice(0,remaining).toWellFormed()
      let cost=structured ? JSON.stringify(text).length : text.length
      while (cost>remaining && text.length) {
        truncated=true
        text=text.slice(0,Math.floor(text.length*remaining/cost)).toWellFormed()
        cost=JSON.stringify(text).length
      }
      remaining-=cost
      return text
    }
    if (!item || typeof item!=='object') return
    if (ArrayBuffer.isView(item)) return hide()
    if (ancestors.has(item)) { truncated=true; return }
    ancestors.add(item)
    remaining-=2
    const array=Array.isArray(item)
    const result=array ? [] : Object.create(null)
    for (const key in item) {
      if (!Object.hasOwn(item,key)) continue
      if (nodes<=0 || remaining<=0) {truncated=true; break}
      if ((!full && key.length>128) || /[\0\ud800-\udfff]/u.test(key) || protectRaw(key)!==key || credential.test(key)) {
        nodes--; redacted=true; continue
      }
      const prop=Object.getOwnPropertyDescriptor(item,key)
      if (!prop || !('value' in prop)) {nodes--; continue}
      remaining-=array ? 1 : JSON.stringify(key).length+2
      const field=clean(prop.value,depth+1)
      if (field!==undefined) {
        if (array) result.push(field)
        else result[key]=field
      }
    }
    ancestors.delete(item)
    return result
  }
  try {
    const safe=clean(value,0)
    if (safe===undefined) return
    let text=typeof safe==='string' ? safe : JSON.stringify(safe,null,2)
    if (text.length>budget && structured) text=JSON.stringify(safe)
    if (text.length>budget) {
      // Preserve valid JSON even if the final scalar exceeded the remaining budget.
      text=JSON.stringify({excerpt:text.slice(0,Math.floor(limit/6)-64).toWellFormed()})
      truncated=true
    }
    return {text,...(truncated && {truncated:true}),...(redacted && {redacted:true})}
  } catch { return {text:hidden,redacted:true} }
}

export function evidence(input,request,status,outcome) {
  const {action,sql,requestData,responseData}=input
  const result={}
  const database=action.startsWith('database.')
  const business=/^(?:memory|prompt|rag|evaluation|skills|models)\./.test(action)
  const full=business || database || action==='session.prompt' || action==='agent.model' ||
    action==='agent.tool' || action.startsWith('agent.subagent.')
  const sensitive=database && typeof sql==='string' && (sql==='[redacted]' || secretSql.test(sql))
  if (database && typeof sql==='string') {
    result.sql=sensitive ? {text:hidden,redacted:true} : snapshot(sql,false,true)
    if (sql!=='[redacted]') result.sql.bytes=Buffer.byteLength(sql)
  }
  // Credentials may also occur in driverSql or result aliases. Keep only
  // execution facts for a credential statement. Never copy credential bodies.
  if (sensitive) {
    const {submitted,completed,rowCount,affectedRows}=responseData??{}
    result.response=snapshot({submitted,completed,rowCount,affectedRows,outcome,status})
    result.response.redacted=true
  } else if (/^auth\./.test(action)) {
    const {operation,targetId}=requestData??{}
    result.request=snapshot({operation:operation??action,targetId:targetId??input.targetId})
    result.response=snapshot({outcome,status,reason:responseData?.reason})
  } else if (business || database || /^(?:access\.|session\.prompt$|agent\.|monitoring\.)/.test(action)) {
    if (requestData!==undefined) result.request=snapshot(requestData,input.requestTruncated===true,full)
    if (responseData!==undefined) result.response=snapshot(responseData,input.responseTruncated===true ||
      (database && responseData?.sampled===true),full)
  }
  if (request || result.request || result.response) {
    result.request??=snapshot({method:request?.method,path:request?.path,operation:action,targetId:input.targetId})
    result.response??=snapshot({status,outcome})
  }
  if (business || action==='monitoring.settings.edit') {
    if (input.beforeData!==undefined) result.before=snapshot(input.beforeData,false,full)
    if (input.afterData!==undefined) result.after=snapshot(input.afterData,false,full)
  }
  return Object.keys(result).length ? result : undefined
}
