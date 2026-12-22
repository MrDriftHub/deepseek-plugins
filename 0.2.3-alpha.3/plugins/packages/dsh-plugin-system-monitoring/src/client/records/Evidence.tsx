import {useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent,type MouseEvent,type ReactNode} from 'react'
import type {Bootstrap,Failure,Hit,HitDetail,Service} from '../transport/api'
import {date,duration,Icon,time} from '../components/Controls'

// Retain native row and cell semantics. Each date button has its own action.
export function rowAction(label:string,open:(trigger:HTMLTableRowElement)=>void) {
  return {
    className:'rd-open-row',tabIndex:0,'aria-label':label,
    onClick:(e:MouseEvent<HTMLTableRowElement>)=>open(e.currentTarget),
    onKeyDown:(e:KeyboardEvent<HTMLTableRowElement>)=>{
      if (e.target!==e.currentTarget || (e.key!=='Enter' && e.key!==' ')) return
      e.preventDefault()
      if (!e.repeat) open(e.currentTarget)
    },
  }
}

export type OpenDetail=(row:Hit|Failure,trigger:HTMLTableRowElement)=>void
export function useRowDetail(query:object) {
  const [selection,set]=useState<{row:Hit|Failure;query:object}>()
  const previous=useRef<{trigger:HTMLTableRowElement;list:HTMLElement;top:number;left:number}>()
  const detail=selection?.query===query?selection.row:undefined
  useLayoutEffect(()=>{
    if (detail) return
    if (selection) {
      // Filters changed. Leave focus in the control that changed the query.
      set(undefined)
    } else if (previous.current) {
      const {list,trigger,top,left}=previous.current
      list.scrollTop=top
      list.scrollLeft=left
      trigger.focus({preventScroll:true})
    }
    previous.current=undefined
  },[detail,selection])
  const open:OpenDetail=(row,trigger)=>{
    const list=trigger.closest<HTMLElement>('.rd-list')
    if (list) previous.current={trigger,list,top:list.scrollTop,left:list.scrollLeft}
    set({row,query})
  }
  return {detail,open,close:()=>set(undefined)}
}

type Item=HitDetail['items'][number]
type Raw=NonNullable<HitDetail['raw']>[number]
const unique=(parts:string[])=>[...new Set(parts.filter(Boolean))].join(' · ')
const isError=(item:Item|Raw)=>item.position==='错误信息' || item.source==='错误信息'
export const timestamp=(at:number)=>time(at)+':'+String(new Date(at).getUTCSeconds()).padStart(2,'0')
export const stamp=(r:Hit|Failure)=>r.at===null?date(r.day)+' 日汇总':timestamp(r.at)

// The scanner records one literal occurrence per phrase and field, not a global text match.
function highlight(text:string,items:Item[]) {
  const ranges=items.filter(item=>item.phrase).map(({phrase})=>{
    const start=text.indexOf(phrase)
    return {start,end:start+phrase.length}
  }).filter(r=>r.start>=0).sort((a,b)=>a.start-b.start)
  const parts:ReactNode[]=[]
  let cursor=0
  for (let i=0;i<ranges.length;i++) {
    const {start}=ranges[i]
    let {end}=ranges[i]
    while (i+1<ranges.length && ranges[i+1].start<end) end=Math.max(end,ranges[++i].end)
    parts.push(text.slice(cursor,start),<mark key={start}>{text.slice(start,end)}</mark>)
    cursor=end
  }
  parts.push(text.slice(cursor))
  return parts
}

function FailureInput({row,request}:{row:Failure;request?:HitDetail['request']}) {
  if (!request?.text && row.origin && !['tools','web','model'].includes(row.origin)) return null
  const label=row.flow==='工具调用'?'工具参数':'请求体'
  if (!request?.text) return <p>此记录未保存{label}。</p>
  return <section className="rd-fragment rd-request-body">
    <h3>{label}
      {row.flow==='模型请求' && <small>最新消息</small>}
      {request.truncated && <small>已截断</small>}
    </h3>
    <pre role="region" aria-label={label} tabIndex={0}>{request.text}</pre>
  </section>
}

function Fields({data,row}:{data:HitDetail;row:Hit|Failure}) {
  const remaining=new Set(data.items)
  const fields:Array<{field:Item|Raw;groups:string[];body:ReactNode[]}>=(data.raw??[]).map(raw=>{
    const matches=data.items.filter(item=>item.source===raw.source && item.path===raw.path &&
      !!item.original===!!raw.original && (!item.phrase || raw.text.includes(item.phrase)))
    for (const match of matches) remaining.delete(match)
    return {field:raw,groups:matches.map(item=>item.group),body:highlight(raw.text,matches)}
  })
  for (const item of remaining) {
    const hidden=item.before===undefined && item.after===undefined
    fields.push({field:item,groups:[item.group],body:[
      item.before,item.phrase && <mark key="phrase">{item.phrase}</mark>,item.after,
      hidden && <small key="hidden">正文已隐藏</small>,
    ]})
  }
  const errors:ReactNode[]=[], others:ReactNode[]=[]
  for (const {field,groups,body} of fields) {
    const raw='text' in field
    const parts=isError(field)?errors:others
    parts.push(<section key={parts.length} className={raw?'rd-fragment rd-raw':'rd-fragment'}>
      <h3>{unique([field.position,field.source,...groups])}
        {field.path && <code>{field.path}</code>}
        {field.original && <small>替换前</small>}
        {!raw && <small>已脱敏</small>}
        {raw && field.truncated && <small>已截断</small>}
      </h3>
      <pre>{body}</pre>
    </section>)
  }
  return <>
    {errors}
    {'code' in row && <FailureInput row={row} request={data.request}/>}
    {others}
    {!fields.length && !('code' in row) && <p>没有可展示的内容。</p>}
    {data.limited && <small>仅展示部分内容。</small>}
    {!row.groups.length && (!('code' in row) || !row.origin || ['tools','web','model'].includes(row.origin)) && <p>未命中已配置的关键词。</p>}
    {row.groups.length>0 && row.category && <small>关键词命中不能单独证明异常原因。</small>}
  </>
}

export function Evidence({service,state,row,summary,close,children,action,context}:{
  service:Service;state:Bootstrap;row:Hit|Failure;summary?:string;close:()=>void;children?:ReactNode
  action?:ReactNode;context?:ReactNode
}) {
  const back=useRef<HTMLButtonElement>(null)
  const [detail,receive]=useState<HitDetail>()
  const [error,fail]=useState(false)
  const {id,day,at}=row
  const failure='code' in row
  const title=failure?'异常详情':'命中详情'
  useLayoutEffect(()=>{back.current?.focus({preventScroll:true})},[])
  useEffect(()=>{
    if (at===null) return
    const controller=new AbortController()
    const {signal}=controller
    service.hitDetail(state,id,day,failure,signal).then(value=>{
      if (!signal.aborted) receive(value)
    }).catch(()=>{if (!signal.aborted) fail(true)})
    return ()=>controller.abort()
  },[service,state,id,day,at,failure])
  const elapsed=(!failure && row.count>1?'平均 ':'')+duration(row.ms)
  return <section className="rd-detail" aria-label={title}>
    <header className="rd-detail-head">
      <button type="button" className="rd-btn" ref={back} onClick={close} aria-label={failure?'返回异常记录':'返回命中记录'}>
        <Icon name="ArrowLeft"/>返回
      </button>
      <h2>{title}</h2>
      <span>{row.name}</span>
      <small>{unique([row.flow,stamp(row),elapsed])}</small>
      {action}
    </header>
    <div className="rd-evidence">
      {row.category && <strong>{unique([row.category,summary??'',failure?row.code:''])}</strong>}
      {context}
      {at===null || detail?.missing ? (failure?<FailureInput row={row}/>:<p>这条历史记录未保存原文。</p>) :
        error?<div role="alert">详情加载失败</div>:
        detail?<Fields data={detail} row={row}/>:<div className="rd-skeleton" role="status" aria-label="正在读取详情"/>}
    </div>
    {children}
  </section>
}
