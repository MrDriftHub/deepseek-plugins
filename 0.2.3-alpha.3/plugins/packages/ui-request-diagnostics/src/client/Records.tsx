import {types,facet} from '../inspect.js'
import {colors,duration,Empty,fmt,Icon,Pick,time} from './Controls'
import type {Bootstrap,Data,Failure,Query,Service} from './api'
import {Evidence,rowAction,type OpenDetail} from './Evidence'
import {useLayoutEffect,useRef} from 'react'

const errors:Record<string,string>={
  DB_TIMEOUT:'查询超时', DB_QUERY_FAILED:'查询失败', UNKNOWN_TOOL:'工具不存在', TOOL_TIMEOUT:'执行超时',
  ENOENT:'文件不存在', EACCES:'访问被拒绝', NETWORK_ERROR:'网络连接失败', TIMEOUT:'请求超时',
  STREAM_INTERRUPTED:'流式响应中断', RPC_ERROR:'接口调用失败', INVALID_JSON:'返回格式异常',
}
function summary(r:Failure) {
  if (r.page) return '返回 HTML 网页'
  return errors[r.code] || (r.status>=400?'HTTP '+r.status:r.code || r.category)
}
type ListProps = {query:Query;rows:Failure[];open:OpenDetail;hidden:boolean;loading?:boolean;failed?:boolean}
function FailureList({query,rows,open,hidden,loading,failed}:ListProps) {
  const scroll=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{if (scroll.current) scroll.current.scrollTop=0},[query])
  return <div ref={scroll} className="rd-scroll rd-list" hidden={hidden} aria-busy={loading}>
    <table className="rd-events" aria-label="异常记录">
      <thead><tr>
        <th>时间</th><th>来源</th><th>异常摘要</th><th>关键词组</th><th>HTTP 状态</th><th>耗时</th>
      </tr></thead>
      <tbody>{rows.map(r=><tr key={r.id}
        {...rowAction('查看异常详情 '+time(r.at)+' '+r.name,trigger=>open(r,trigger))}>
        <td>{time(r.at)}</td>
        <td title={r.name}>{r.name}</td>
        <td title={summary(r)} style={{color:colors[types.indexOf(r.category)]}}><i className="rd-dot"/>{summary(r)}</td>
        <td title={r.groups.join('、')}>{r.groups.join('、')||'—'}</td><td>{r.status||'—'}</td>
        <td>{duration(r.ms)}</td>
      </tr>)}</tbody>
    </table>
    {loading?<div className="rd-skeleton" role="status" aria-label="正在读取异常记录"/>:
      !failed && !rows.length && <Empty>暂无匹配的异常记录</Empty>}
  </div>
}

type Filter = (q:Partial<Query>)=>void
type Pagination = Pick<Query,'offset'|'pageSize'>
export function Pager({count,query,filter,label='异常记录分页'}:{
  count:number;query:Pagination;filter:(patch:Partial<Pagination>)=>void;label?:string
}) {
  const {offset,pageSize}=query
  const pages=Math.max(1,Math.ceil(count/pageSize))
  const current=Math.floor(offset/pageSize)+1
  const start=Math.max(1,Math.min(current-2,pages-4))
  function go(page:number) {
    if (page!==current) filter({offset:(page-1)*pageSize})
  }
  return <footer className="rd-pager">
    <span>共 {fmt(count)} 条</span>
    <Pick name="每页条数" value={pageSize} options={[10,20,50,100]} format={size=>'每页 '+size+' 条'}
      change={pageSize=>filter({pageSize})}/>
    <nav aria-label={label}>
      <button aria-label="上一页" disabled={current<=1} onClick={()=>go(current-1)}><Icon name="ChevronLeft"/></button>
      {Array.from({length:Math.min(pages,5)},(_,i)=>start+i).map(page=>
        <button key={page} aria-current={current===page?'page':undefined} onClick={()=>go(page)}>{page}</button>)}
      <button aria-label="下一页" disabled={current>=pages} onClick={()=>go(current+1)}><Icon name="ChevronRight"/></button>
    </nav>
  </footer>
}

export function Records({data,count,failed,query,filter,open,hidden}:{
  data?:Data;count:number;failed:boolean;query:Query;filter:Filter;open:OpenDetail;hidden:boolean
}) {
  const search=useRef<HTMLInputElement>(null)
  return <>
    <div className="rd-dims">
      <Pick name="异常类型" options={['',...types]} value={query.category} format={s=>s||'全部分类'} change={category=>filter({category})}/>
      <div className="rd-search">
        <Icon name="Search"/>
        <input ref={search} type="search" aria-label="搜索异常" placeholder="来源、错误码或关键词组" value={query.search}
          maxLength={100} onChange={e=>filter({search:e.target.value})}/>
        {query.search && <button type="button" aria-label="清空搜索" onClick={()=>{filter({search:''});search.current?.focus()}}>
          <Icon name="X" size={14}/></button>}
      </div>
    </div>
    <FailureList query={query} rows={data?.failures??[]} loading={!data && !failed} failed={failed} open={open} hidden={hidden}/>
    {!hidden && !failed && <Pager count={count} query={query} filter={filter}/>}
  </>
}
export function Detail({row:r,close,state,service}:{row:Failure;close:()=>void;state:Bootstrap;service:Service}) {
  const pairs = [
    ['请求链路',facet(r,'请求链路')[0]],['HTTP 状态',r.status||''],['响应类型',r.mime],['网页分类',r.page],
    ['请求体大小',r.bytes==null?'':fmt(r.bytes)+' B'],['内容类型',r.kinds.join('、')],['内容来源',r.sources.join('、')],
    ['命中分组',r.groups.join('、')],['检测位置',r.positions.join('、')],
  ]
  return <Evidence row={r} state={state} service={service} close={close} summary={summary(r)}>
    {r.page==='原因未明' && <p>接口返回了网页，现有信息无法确认是否触发风控。</p>}
    <details className="rd-meta">
      <summary>请求信息</summary>
      <dl>{pairs.filter(([,v])=>v).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {r.limited && <small>内容较长，仅检测了部分字段。</small>}
    </details>
  </Evidence>
}
