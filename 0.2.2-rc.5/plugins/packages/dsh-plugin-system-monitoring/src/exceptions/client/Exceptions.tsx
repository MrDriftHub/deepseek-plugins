import {useLayoutEffect,useRef} from 'react'
import {facet,scopes,types} from '../../inspect.js'
import {duration,Empty,fmt,Icon,Pick,time} from '../../client/components/Controls'
import {Pager} from '../../client/components/Pager'
import {Evidence,rowAction,timestamp,type OpenDetail} from '../../client/records/Evidence'
import {endReasonLabel} from '../../client/records/outcomes'
import type {Bootstrap,Data,Failure,Query,Service} from '../../client/transport/api'
import {categories,levels,origins,recoveries} from '../taxonomy.js'

// Historical categories are still selectable without remapping the stored value.
const allTypes=['',...new Set([...categories,...types])]
const sourceLabels:Record<string,string>=origins
const recoveryLabels:Record<string,string>=recoveries
const errors:Record<string,string>={
  DB_TIMEOUT:'查询超时',DB_QUERY_FAILED:'查询失败',UNKNOWN_TOOL:'工具不存在',TOOL_TIMEOUT:'执行超时',
  ENOENT:'文件不存在',EACCES:'访问被拒绝',NETWORK_ERROR:'网络连接失败',TIMEOUT:'请求超时',
  STREAM_INTERRUPTED:'流式响应中断',RPC_ERROR:'接口调用失败',INVALID_JSON:'返回格式异常',
  RATE_LIMIT:'请求频率超过上限',TOO_MANY_REQUESTS:'请求频率超过上限',
  SSH_CONNECTION:'远程连接失败',CONFIG_ERROR:'服务配置错误',
}
function summary(row:Failure) {
  if (row.page) return '返回 HTML 网页'
  return errors[row.code] || (row.status>=400?'HTTP '+row.status:row.code || row.category)
}
function source(row:Failure) {
  return row.origin ? sourceLabels[row.origin] : row.flow
}
function recovery(row:Failure) {
  return recoveryLabels[row.recovery??'unknown']
}

type Props={
  data?:Data; count:number; failed:boolean; query:Query
  filter:(patch:Partial<Query>)=>void; open?:OpenDetail; hidden:boolean
}
export function Exceptions({data,count,failed,query,filter,open,hidden}:Props) {
  const search=useRef<HTMLInputElement>(null)
  const scroll=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{if (scroll.current) scroll.current.scrollTop=0},[query])
  return <>
    <div className="rd-dims rd-exception-filters">
      <Pick name="异常来源" options={['',...Object.keys(origins)]} value={query.origin}
        format={key=>sourceLabels[key] || '全部来源'} change={origin=>filter({origin})}/>
      <Pick name="异常类型" options={allTypes} value={query.category}
        format={value=>value || '全部类型'} change={category=>filter({category})}/>
      <Pick name="异常等级" options={['',...levels]} value={query.severity}
        format={value=>value || '全部等级'} change={severity=>filter({severity})}/>
      <Pick name="恢复状态" options={['',...Object.keys(recoveries)]} value={query.recovery}
        format={key=>recoveryLabels[key] || '全部状态'} change={recovery=>filter({recovery})}/>
      <div className="rd-search">
        <Icon name="Search"/>
        <input ref={search} type="search" aria-label="搜索异常" placeholder="对象、错误码或关联 ID" value={query.search}
          maxLength={100} onChange={e=>filter({search:e.target.value})}/>
        {query.search && <button type="button" aria-label="清空搜索" onClick={()=>{filter({search:''});search.current?.focus()}}>
          <Icon name="X" size={14}/></button>}
      </div>
    </div>
    <div ref={scroll} className="rd-scroll rd-list rd-exceptions" hidden={hidden} aria-busy={!data && !failed}>
      <table className="rd-events" aria-label="异常记录">
        <thead><tr>
          <th>时间</th><th>来源</th><th>对象</th><th>异常类型</th><th>等级</th>
          <th>异常摘要</th><th>恢复状态</th><th>关键词组</th><th>HTTP 状态</th><th>耗时</th>
        </tr></thead>
        <tbody>{data?.failures.map(row=><tr key={row.id}
          {...(open && rowAction('查看异常详情 '+time(row.at)+' '+row.name,trigger=>open(row,trigger)))}>
          <td>{time(row.at)}</td>
          <td title={source(row)}>{source(row) || '—'}</td>
          <td title={row.name}>{row.name}</td>
          <td title={row.category}>{row.category}</td>
          <td data-severity={row.severity}>{row.severity || '—'}</td>
          <td title={summary(row)}>{summary(row)}</td>
          <td data-recovery={row.recovery}>{recovery(row) || '—'}</td>
          <td title={row.groups.join('、')}>{row.groups.join('、') || '—'}</td>
          <td>{row.status || '—'}</td>
          <td>{duration(row.ms)}</td>
        </tr>)}</tbody>
      </table>
      {!data && !failed ? <div className="rd-skeleton" role="status" aria-label="正在读取异常记录"/> :
        !failed && !data?.failures.length && <Empty>暂无匹配的异常记录</Empty>}
    </div>
    {!hidden && !failed && <Pager count={count} query={query} filter={filter}/>}
  </>
}

function Context({row:r}:{row:Failure}) {
  const calls=r.affectedCalls??[]
  const count=r.affected??calls.length
  return <>
    <div className="rd-exception-context">
      {r.origin && source(r)!==r.flow && <span>{source(r)}</span>}
      {r.severity && <span data-severity={r.severity}>{r.severity}</span>}
      {r.originalSeverity && r.originalSeverity!==r.severity && <span>首次等级 {r.originalSeverity}</span>}
      {r.recovery && <span data-recovery={r.recovery}>{recovery(r)}</span>}
      {r.recoveredAt!=null && <span>恢复时间 {timestamp(r.recoveredAt)}</span>}
      {r.attempt!=null && <span>第 {r.attempt} 次尝试</span>}
    </div>
    {r.message && <section className="rd-fragment">
      <h3>原始错误</h3>
      <pre>{r.message}</pre>
    </section>}
    {count>0 && <section className="rd-fragment rd-affected">
      <h3>受影响调用 <small>{fmt(count)} 次{count>calls.length && calls.length>0 && '，仅显示 '+calls.length+' 次'}</small></h3>
      {calls.length>0 && <ol>{calls.map((call,i)=><li key={i}>
        <time>{timestamp(call.at)}</time>
        <span>{sourceLabels[call.origin] || '—'}</span>
        <span>{call.name}</span>
        {call.code && <code>{call.code}</code>}
      </li>)}</ol>}
    </section>}
  </>
}

type DetailProps={
  row:Failure; close:()=>void; state:Bootstrap; service:Service; audit?:(key:string)=>void
}
export function ExceptionDetail({row:r,close,state,service,audit}:DetailProps) {
  // A browser receipt has its own event ID. Only the server request links it to an audit row.
  const key=r.origin==='web' ? r.requestId : r.eventId || r.requestId || r.traceId
  const pairs = [
    ['请求链路',scopes.includes(r.flow) && facet(r,'请求链路')[0]],
    ['结束原因',endReasonLabel(r.endReason)],['HTTP 状态',r.status||''],['响应类型',r.mime],['网页分类',r.page],
    ['请求体大小',r.bytes==null?'':fmt(r.bytes)+' B'],['内容类型',r.kinds.join('、')],['内容来源',r.sources.join('、')],
    ['命中分组',r.groups.join('、')],['检测位置',r.positions.join('、')],
    ['请求 ID',r.requestId],['事件 ID',r.eventId],['原始异常 ID',r.causeId],['问答 ID',r.traceId],
    ['调用 ID',r.spanId],['上级调用 ID',r.parentSpanId],['运行 ID',r.runId],['操作 ID',r.operationId],
  ]
  return <Evidence row={r} state={state} service={service} close={close} summary={summary(r)}
    context={r.origin && <Context row={r}/>}
    action={audit && key && key.length<=100 &&
      <button className="rd-btn rd-related-audit" type="button" onClick={()=>audit(key)}>查看关联审计</button>}>
    {r.page==='原因未明' && <p>接口返回了网页，现有信息无法确认是否触发风控。</p>}
    <details className="rd-meta">
      <summary>请求信息</summary>
      <dl>{pairs.filter(([,v])=>v).map(([label,value])=><div key={String(label)}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {r.limited && <small>内容较长，仅检测了部分字段。</small>}
    </details>
  </Evidence>
}
