import type { ConversationController } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { inspector, kindOf } from '../../inspect.js'
import type { Runtime, BrowserRule } from '../transport/api'

type Composer = Pick<ConversationController,'sendSession'|'updateQueue'>
type Lookup = () => Runtime | Promise<Runtime>
type Submitted = {revision:string; id:string; edit:boolean; text:string; hits:number[]
  evidence:Array<{group:number;word:number;position:number;source:string;path:string;original:true}>
  clipped:boolean}

// This operates on plain user prose in the composer, before the local echo.
// No command, quoted message, code, structured data or tool payload is an input.
function plain(text:string) {
  return !/^[ \t]*(?:[\/!>#\x60{]|~~~|\[[ \t]*["{\d])|\x60|(?:^|\n) {4}\S/m.test(text) &&
    kindOf(text,'') === '普通文本' &&
    !/(?:^|\n)[ \t]*(?:\$\s+|(?:select|insert|update|delete|alter|drop|create|truncate|exec|grant|revoke|import|function|class|def|printf|echo|bash|python3?|powershell|sudo|curl)\b)|=>|[{}]|<\/?\w+[^>]*>/i.test(text)
}

const escapeLiteral = (s:string)=>s.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')
function mapText(text:string,rules:BrowserRule[]) {
  const values=new Map<string,string>()
  for(const group of rules) {
    if (!group.enabled || !group.scope.includes('请求体')) continue
    for(const {phrase,replacement} of group.replacements ?? []) {
      if (phrase && replacement && group.words.includes(phrase)) values.set(phrase,replacement)
    }
  }
  if (!values.size) return text
  // Longest phrase at the leftmost occurrence wins. Callback output is literal
  // (including $-sequences) and never fed through another mapping.
  const alternatives=[...values.keys()].sort((a,b)=>b.length-a.length).map(escapeLiteral)
  const pattern = new RegExp(alternatives.join('|'),'g')
  let size = text.length
  const result=text.replace(pattern,match=>{
    const target=values.get(match) ?? match
    size+=target.length-match.length
    if (size>Math.max(text.length,256*1024)) throw new Error('替换后消息过长，请缩短内容')
    return target
  })
  if (result!==text && !plain(result)) throw new Error('替换结果须为普通聊天文本，请检查替换规则')
  return result
}

export function replaceMessage(text:string,rules:BrowserRule[]) {
  return plain(text) ? mapText(text,rules) : text
}

// Correlate the original hit indices with the matching browser report only.
// Kept for the duration of one submission, never attach metadata to a message.
export class Submissions {
  private pending=new Set<Submitted>()
  take(state:Runtime,path:string,payload:any) {
    const edit=path==='session/updateQueue'
    const id=edit ? payload?.itemId : payload?.childSessionId ?? payload?.sessionId
    const content=edit ? payload?.action?.content : payload?.content
    if (!id || !Array.isArray(content)) return
    for(const entry of this.pending) {
      if(entry.revision!==state.revision || entry.edit!==edit || entry.id!==id) continue
      for(let i=content.length-1;i>=0;i--){
        if(content[i]?.type!=='text' || content[i].text!==entry.text) continue
        this.pending.delete(entry)
        const {hits,evidence,clipped}=entry
        const path=(edit?'request.action':'request')+'.content['+i+'].text'
        const mapped={source:'用户输入',path,position:0,value:entry.text}
        return {hits,evidence:evidence.map(item=>({...item,path})),clipped,mapped}
      }
    }
  }
  async send<T>(get:Lookup,id:string,edit:boolean,text:string,next:(value:string)=>Promise<T>) {
    if (!plain(text)) return next(text)
    const state=await get()
    const rules=state.value.rules
    const value=mapText(text,rules)
    if(value===text || !state.value.web) return next(value)
    const scan=inspector(rules)
    scan.inspect(text,'用户输入','request')
    // Only pass indices for text that was replaced before submission.
    const result=scan.result(true)
    const evidence=(result.evidence??[]).map(({group,word,position,source,path})=>
      ({group,word,position,source,path,original:true as const}))
    const entry={revision:state.revision,id,edit,text:value,hits:result.hits as number[],
      evidence,clipped:!!(result.evidenceLimited || result.limited)}
    this.pending.add(entry)
    try {return await next(value)}
    finally {this.pending.delete(entry)}
  }
}

// DSH Alpha.3 exposes the instance methods but no plain-text submit event.
// Scope the adapter to this service instance and keep the calling Session's receiver.
export function bindComposer(host:Composer,get:Lookup,submissions:Submissions) {
  const send=host.sendSession, update=host.updateQueue
  if(typeof send!=='function'||typeof update!=='function') throw new Error('监控中心无法接入聊天输入')
  let active=true
  const methods:Composer={
    sendSession(session,text,...rest) {
      const next=(value:string)=>send.call(this,session,value,...rest)
      if(!active || !text) return next(text)
      return submissions.send(get,session.sessionId,false,text,next)
    },
    updateQueue(item,action) {
      if(!active || action.kind!=='edit' || action.content.length!==1) return update.call(this,item,action)
      const part=action.content[0]
      return submissions.send(get,item,true,part.text,value=>
        update.call(this,item,value===part.text ? action : {...action,content:[{...part,text:value}]}))
    },
  }
  const restore:Array<()=>void>=[]
  const dispose=()=>{active=false;for(const undo of restore) undo()}
  try {
    for (const key of ['sendSession','updateQueue'] as const) {
      const before=Object.getOwnPropertyDescriptor(host,key)
      const value=methods[key]
      Object.defineProperty(host,key,{configurable:true,writable:true,value})
      restore.push(()=>{
        if(Object.getOwnPropertyDescriptor(host,key)?.value!==value) return
        if(before) Object.defineProperty(host,key,before)
        else Reflect.deleteProperty(host,key)
      })
    }
    return dispose
  } catch(error) {dispose();throw error}
}
