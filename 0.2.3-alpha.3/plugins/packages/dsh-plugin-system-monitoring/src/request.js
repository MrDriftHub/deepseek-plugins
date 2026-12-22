import { privateKey, rawLimit, structured } from './inspect.js'
import { protectRaw } from './raw.js'

// One bounded business input per recorded failure. Never serialize an adapter
// request, RPC envelope, replay state, tool declarations or session metadata.
const excluded=/^(?:system(?:prompt|message|instruction)?s?|developer|instructions|history|messages|conversation|transcript|tools|toolhistory|replaystate|source|sessionid|accountid|userid|username|ownerid|rpcid|toolcallid|attachments?|image|file|reasoning|signature|auth|privatekey|key|pass|sid|psk|proto|prototype|constructor)$/i
const omitted=/^(?:image|file|reasoning|tool-addition|tool-removal)$/
export const requestLimit=2*rawLimit

function snapshot() {
  let left=rawLimit,nodes=4096,work=4*rawLimit,truncated=false
  function cut() {truncated=true;return undefined}
  function clean(value,depth) {
    if (--nodes<0 || depth>12 || left<=0) return cut()
    if (value==null || typeof value==='number' || typeof value==='boolean') return value
    if (typeof value==='string') {
      if ((work-=value.length)<0) return cut()
      if (structured(value)) {
        // A text block or tool argument can itself contain a serialized request.
        try {
          const nested=JSON.parse(value)
          const filtered=clean(nested,depth+1)
          if (filtered===undefined) return
          return JSON.stringify(filtered)
        } catch { return cut() }
      }
      const safe=protectRaw(value)
      if (safe===null) return cut()
      // Charge escaped length so control characters cannot inflate the report.
      let text=safe,cost=JSON.stringify(text).length
      while (cost>left && text.length) {
        truncated=true
        text=text.slice(0,Math.min(left,Math.floor(text.length*left/cost))).replace(/[\ud800-\udbff]$/,'')
        cost=JSON.stringify(text).length
      }
      left-=cost
      return text
    }
    if (typeof value!=='object' || typeof value.type==='string' && omitted.test(value.type) ||
        typeof value.role==='string' && /^(?:system|developer)$/i.test(value.role)) return
    const array=Array.isArray(value)
    const result=array ? [] : Object.create(null)
    for (const key in value) {
      if (!Object.hasOwn(value,key)) continue
      if (left<=0 || nodes<=0) {cut();break}
      if (key.length>128 || excluded.test(key.replace(/[._ -]/g,'')) || (privateKey.test(key) && !(key==='maxTokens' && typeof value[key]==='number')) ||
          /[\0\ud800-\udfff]/u.test(key) || protectRaw(key)!==key) {nodes--;continue}
      left-=JSON.stringify(key).length
      const item=clean(value[key],depth+1)
      if (item!==undefined) {
        if (array) result.push(item)
        else result[key]=item
      }
    }
    return result
  }
  return {clean:value=>clean(value,0),finish(value) {
    if (value===undefined) return
    let text=JSON.stringify(value,null,2)
    if (text.length>requestLimit) text=JSON.stringify(value)
    if (text.length>requestLimit) {
      truncated=true
      text=text.slice(0,requestLimit).replace(/[\ud800-\udbff]$/,'')
    }
    return {text,...(truncated && {truncated:true})}
  }}
}

function textBlocks(content) {
  if (!Array.isArray(content)) return typeof content==='string'?content:undefined
  return content.filter(block=>block?.type==='text' && typeof block.text==='string')
    .map(({text})=>({type:'text',text}))
}

export function modelRequest(options) {
  // Auxiliary title/compaction requests can put a whole transcript into one block.
  if (options.purpose) return
  const {provider,model,reasoningEffort,temperature,maxTokens,stop,messages}=options
  const body=snapshot()
  const result=body.clean({provider,model,reasoningEffort,temperature,maxTokens,stop})
  for (let i=messages.length-1;i>=0;i--) {
    const {role,source,content}=messages[i]
    if (role==='assistant') break
    if ((role!=='user' && role!=='tool') || (source && source.kind!==role)) continue
    // Never fall back to an older message if this one is empty or attachment-only.
    result.messages=[body.clean({role,content:textBlocks(content)})]
    break
  }
  return body.finish(result)
}

export function toolRequest(args) {
  const body=snapshot()
  return body.finish(body.clean(args??{}))
}

// Only the current business fields of the four monitored routes may cross
// the browser boundary. The server applies the same projection independently.
export function webRequest(path,payload) {
  if (!payload || typeof payload!=='object' || Array.isArray(payload)) return
  const body=snapshot()
  const text=value=>typeof value==='string'?value:undefined
  const content=textBlocks(payload.content)
  const input=path==='dsh-db/query' ? {sql:text(payload.sql)} :
    path==='session/updateQueue' && payload.action?.content ? {action:{content:textBlocks(payload.action.content)}} :
    content!==undefined ? {content} : {text:text(payload.text),prompt:text(payload.prompt)}
  const projected=body.clean(input)
  if (Object.keys(projected).length) return body.finish(projected)
}

export function reportedRequest(path,request) {
  if (!request) return
  try {
    const saved=webRequest(path,JSON.parse(request.text))
    if (saved && request.truncated) saved.truncated=true
    return saved
  } catch { return undefined }
}
