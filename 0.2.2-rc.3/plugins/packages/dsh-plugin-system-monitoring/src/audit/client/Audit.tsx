import {useEffect, useRef, useState} from 'react'
import {Empty, Icon, Modal, Pick} from '../../client/components/Controls'
import {rowAction} from '../../client/records/Evidence'
import {Pager} from '../../client/components/Pager'
import {endReasonLabel} from '../../client/records/outcomes'
import {detail, download, list, trace, type Download, type Entry, type Page, type Query} from './api'

const categories:Record<string,string>={
  '':'全部分类',identity:'身份认证',access:'权限管理',configuration:'配置变更',resource:'资源操作',database:'数据库操作',conversation:'问答与工具',export:'数据导出',server:'服务与请求',
}
const actorTypes:Record<string,string>={'':'全部主体',user:'用户',agent:'智能体',system:'系统',anonymous:'未登录',unknown:'未标注'}
const sections={sql:'SQL 语句',request:'请求数据',response:'响应数据',before:'变更前',after:'变更后'} as const
const results:Record<string,string>={'':'全部结果',success:'成功',failure:'失败',deny:'拒绝'}
const targets:Record<string,string>={
  role:'角色',org:'组织',organization:'组织',member:'成员',account:'账号',user:'用户',
  plugin:'插件',audit:'审计记录',session:'会话',http:'HTTP',settings:'设置',model:'模型',
  tool:'工具',schedule:'自动化任务',connection:'数据库连接',database:'数据库',
}
const metadata:Record<string,string>={
  runId:'运行 ID',taskId:'任务 ID',rootSessionId:'主会话 ID',parentSessionId:'上级会话 ID',parentCallId:'委派调用 ID',
  depth:'委派层级',provider:'提供方',local:'本地执行',agentName:'子智能体',sessionId:'会话 ID',workspaceId:'工作区 ID',promptId:'提问 ID',callId:'调用 ID',rootCallId:'根调用 ID',callIds:'发起调用',inputCallIds:'接收工具结果',submitted:'已提交驱动',completed:'已执行完成',changedFields:'变更项',trigger:'触发方式',
  origin:'发起来源',reason:'原因',turn:'轮次',step:'步骤',mode:'会话类型',requestBytes:'请求字节数',responseBytes:'响应字节数',
  previousPermissions:'原权限',previousDelegable:'原可委派权限',addedDelegable:'新增可委派',removedDelegable:'移除可委派',
  previousRoleIds:'原角色 ID',addedRoleIds:'新增角色 ID',removedRoleIds:'移除角色 ID',
  permissions:'权限',delegable:'可委派权限',added:'新增项',removed:'移除项',roleIds:'角色 ID',memberIds:'成员 ID',
  operation:'操作类型',resource:'资源',revision:'修订号',authorizationVersion:'授权修订号',format:'文件格式',
  count:'数量',durationMs:'耗时（毫秒）',status:'HTTP 状态',code:'错误码',
}
function actor(row:Entry) {
  if (row.actorName) return row.actorName
  if (row.actorId==='anonymous') return '未登录'
  if (row.actorId==='system') return '系统'
  return row.actorId
}
function targetType(row:Entry) {
  return row.targetType ? targets[row.targetType] || row.targetType : '—'
}
function target(row:Entry) {
  if (row.targetType==='audit' && row.targetId==='all') return '全部审计记录'
  const type=row.targetType && targetType(row)
  return [type,row.targetName || row.targetId].filter(Boolean).join(' · ') || '—'
}
function stamp(at:number) {
  return new Date(at+28800000).toISOString().slice(0,19).replace('T',' ')
}
function describe(value:unknown) {
  if (Array.isArray(value)) return value.length ? value.join('、') : '无'
  return typeof value==='boolean' ? value?'是':'否' : String(value)
}
type Locate=(value:string,relatedSession?:string)=>void
function Outcome({entry}:{entry:Entry}) {
  const result=results[entry.outcome] || entry.outcome
  const reason=endReasonLabel(entry.endReason)
  return <>{result}{reason && reason!==result && <small>{reason}</small>}</>
}
function Description({entry:r,locate}:{entry:Entry;locate:Locate}) {
  function link(value:string,scope?:unknown) {
    if (value.length>100) return value
    return <button className="rd-audit-id" title="查看关联记录" onClick={()=>locate(value,typeof scope==='string' ? scope : undefined)}>{value}</button>
  }
  const pairs=[
    ['时间',stamp(r.at)],['操作',r.label],['操作标识',r.action!==r.label && r.action],
    ['分类',categories[r.category]],['结果',results[r.outcome]],
    ['结束原因',endReasonLabel(r.endReason)],['事件 ID',r.eventId && link(r.eventId)],
    ['问答 ID',r.traceId && link(r.traceId)],
    ['原始异常 ID',r.causeId && r.causeId!==r.eventId && link(r.causeId)],
    ['操作 ID',r.operationId && link(r.operationId)],['尝试序号',r.attempt],
    ['调用标识',r.spanId && r.spanId!==r.eventId && link(r.spanId)],
    ['上级调用标识',r.parentSpanId && link(r.parentSpanId)],
    ['主体类型',actorTypes[r.actorType??'unknown']],['操作者',actor(r)],['账号 ID',r.actorName && r.actorId!=='anonymous' && r.actorId],
    ['对象',target(r)],['对象 ID',r.targetName && r.targetId],['来源',r.source],['来源 IP',r.ip],
    ['请求',[r.method,r.path].filter(Boolean).join(' ')],['请求 ID',link(r.requestId)],
    ...Object.entries(r.details??{}).map(([k,v])=>[metadata[k] || k,
      (k==='callIds'||k==='inputCallIds') && Array.isArray(v) ? v.map(id=><div key={id}>{link(id,r.details?.sessionId)}</div>) :
      ['sessionId','rootSessionId','parentSessionId','taskId','runId'].includes(k) && typeof v==='string' ? link(v) :
      ['callId','promptId','rootCallId','parentCallId'].includes(k) && typeof v==='string' ? link(v,
        k==='parentCallId' ? r.details?.parentSessionId : k==='promptId' ? r.details?.rootSessionId ?? r.details?.sessionId : r.details?.sessionId) :
        describe(v)]),
  ]
  return <>
    <dl>{pairs.map(([k,v])=>v?<div key={String(k)} className={typeof v!=='string' || v.length>22 ? 'rd-audit-wide' : ''}><dt>{k}</dt><dd>{v}</dd></div>:null)}</dl>
    <Evidence entry={r}/>
  </>
}

function Evidence({entry:r}:{entry:Entry}) {
  return <>
    {(Object.keys(sections) as (keyof typeof sections)[]).map(key=>{
      const item=r.evidence?.[key]
      if (!item) return null
      return <section key={key} className="rd-fragment">
        <h3>{sections[key]}{item.bytes!==undefined && <small>{item.bytes} 字节</small>}
          {item.truncated && <small>仅展示部分内容</small>}{item.redacted && <small>已排除凭据</small>}</h3>
        <pre tabIndex={0}>{item.text}</pre>
      </section>
    })}
    {r.error && <section className="rd-fragment"><h3>错误日志</h3>
      <pre>{[r.error.name,r.error.code,r.error.message,r.error.position && '错误位置 '+r.error.position,...(r.error.frames??[])].filter(Boolean).join('\n')}</pre>
    </section>}
  </>
}

function ExportButtons({binding,entry,whole=false}:{binding:string;entry?:Entry;whole?:boolean}) {
  const active=useRef<AbortController|undefined>(undefined)
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  useEffect(()=>()=>active.current?.abort(),[])
  useEffect(()=>{
    if (!failed) return
    const timer=window.setTimeout(()=>setFailed(false),3500)
    return ()=>window.clearTimeout(timer)
  },[failed])
  async function run(action:Download) {
    if (active.current) return
    const request=active.current=new AbortController()
    setBusy(true)
    setFailed(false)
    try { await download(binding,action,entry?.id,request.signal) }
    catch { if (!request.signal.aborted) setFailed(true) }
    finally {
      active.current=undefined
      if (!request.signal.aborted) setBusy(false)
    }
  }
  return <div className="rd-audit-export" aria-busy={busy}>
    {failed && <span role="alert">下载失败</span>}
    {!whole && entry?.error && <button className="rd-btn" type="button" disabled={busy} onClick={()=>run('error')}>下载错误日志</button>}
    <button className="rd-btn" type="button" disabled={busy} onClick={()=>run(whole ? 'traceDownload' : entry ? 'download':'export')}>
      <Icon name="Download"/>{whole?'下载本轮':entry?'下载操作数据':'下载全部日志'}
    </button>
  </div>
}

type Props={binding:string}

function useRecord(binding:string,id:string) {
  const [entry,show]=useState<Entry|null>()
  useEffect(()=>{
    const controller=new AbortController()
    void detail(binding,id,controller.signal).then(row=>{
      if (!controller.signal.aborted) show(row)
    }).catch(()=>{if(!controller.signal.aborted) show(null)})
    return ()=>controller.abort()
  },[id,binding])
  return entry
}

function TraceEvidence({binding,id}:Props & {id:string}) {
  const entry=useRecord(binding,id)
  if (entry===undefined) return <div className="rd-skeleton" role="status" aria-label="正在读取详情"/>
  if (!entry) return <Empty>操作详情加载失败</Empty>
  return <Evidence entry={entry}/>
}

function TraceRow({binding,row}:Props & {row:Entry}) {
  const [open,setOpen]=useState(false)
  const call=row.details?.callId
  const step=row.details?.step
  const child=typeof row.details?.depth==='number' ? row.details : undefined
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>
      <time title={stamp(row.at)}>{stamp(row.at).slice(11)}</time>
      <span>{child && (child.agentName || '子智能体 '+child.depth+' 层')+' · '}{row.label}{row.targetType!=='session' && row.targetId && ' · '+row.targetId}</span>
      {typeof step==='number' && <small>第 {step} 步</small>}
      <span data-result={row.outcome}><Outcome entry={row}/></span>
    </summary>
    {open && <div className="rd-trace-body">
      {child && <small>子会话　{describe(child.sessionId)}{child.parentCallId ? '　委派调用　'+describe(child.parentCallId) : ''}</small>}
      {typeof call==='string' && <small>调用 ID　{call}</small>}
      <TraceEvidence binding={binding} id={row.id}/>
    </div>}
  </details>
}

function QuestionTrace({binding,entry,back}:Props & {entry:Entry;back:()=>void}) {
  const [rows,show]=useState<Entry[]|null>()
  useEffect(()=>{
    const controller=new AbortController()
    void trace(binding,entry.id,controller.signal).then(data=>{
      if (!controller.signal.aborted) show(data.rows)
    }).catch(()=>{if(!controller.signal.aborted) show(null)})
    return ()=>controller.abort()
  },[binding,entry.id])
  return <>
    <div className="rd-trace-actions">
      <button type="button" className="rd-btn" onClick={back}>返回操作详情</button>
      {!!rows?.length && <ExportButtons binding={binding} entry={entry} whole/>}
    </div>
    <div className="rd-trace">
      {rows===undefined ? <div className="rd-skeleton" role="status" aria-label="正在读取本轮问答"/> :
        !rows ? <Empty>本轮问答加载失败</Empty> : !rows.length ? <Empty>暂无关联记录</Empty> :
        rows.map(row=><TraceRow key={row.id} binding={binding} row={row}/>)}
    </div>
  </>
}

function Inspector({id,binding,close,locate}:Props & {id:string;close:()=>void;locate:Locate}) {
  const entry=useRecord(binding,id)
  const [whole,setWhole]=useState(false)
  return <div className="rd-audit-detail"><Modal title={whole?'问答追溯':'操作详情'} close={close}>
    {entry===undefined ? <div className="rd-skeleton" role="status" aria-label="正在读取详情"/> :
      !entry ? <Empty>操作详情加载失败</Empty> :
      whole ? <QuestionTrace binding={binding} entry={entry} back={()=>setWhole(false)}/> : <>
        {entry.traceId && <button type="button" className="rd-btn" onClick={()=>setWhole(true)}>查看本轮问答</button>}
        <Description entry={entry} locate={locate}/>
        <ExportButtons binding={binding} entry={entry}/>
      </>}
  </Modal></div>
}

type LogProps=Props & {lookup?:string}
export function Audit(props:LogProps) {
  return <AuditLog {...props} key={JSON.stringify([props.binding,props.lookup])}/>
}

function AuditLog(props:LogProps) {
  const [query,setQuery]=useState<Query>({category:'',result:'',actorType:'',days:0,search:props.lookup??'',offset:0,pageSize:50})
  const [result,show]=useState<{query:Query;page?:Page}>()
  const [id,inspect]=useState<string>()
  const scroll=useRef<HTMLDivElement>(null)
  const search=useRef<HTMLInputElement>(null)
  useEffect(()=>{if (props.lookup) search.current?.focus({preventScroll:true})},[props.lookup])
  function filter(change:Partial<Query>) {setQuery(current=>({...current,offset:0,...change}))}

  useEffect(()=>{
    const controller=new AbortController()
    const timer=window.setTimeout(async()=>{
      try {
        const page=await list(props.binding,query,controller.signal)
        if (controller.signal.aborted) return
        if (query.offset && query.offset>=page.count) { filter({}); return }
        if (scroll.current) scroll.current.scrollTop=0
        show({query,page})
      } catch { if(!controller.signal.aborted) show({query}) }
    },query.search ? 200:0)
    return ()=>{controller.abort();window.clearTimeout(timer)}
  },[props.binding,query])
  const page=result?.query===query ? result.page : undefined
  const loading=result?.query!==query
  return <>
    <div className="rd-dims rd-audit-filters">
      <Pick name="审计分类" options={Object.keys(categories)} format={key=>categories[key]}
        value={query.category} change={category=>filter({category})}/>
      <Pick name="主体类型" options={Object.keys(actorTypes)} format={key=>actorTypes[key]}
        value={query.actorType} change={actorType=>filter({actorType})}/>
      <Pick name="操作结果" options={Object.keys(results)} format={key=>results[key]}
        value={query.result} change={result=>filter({result})}/>
      <Pick name="时间范围" options={[0,1,7,30,90]} format={n=>n===0?'全部时间':n===1?'近 24 小时':'近 '+n+' 天'}
        value={query.days} change={days=>filter({days})}/>
      {query.relatedSession && <button type="button" className="rd-audit-scope" title={query.relatedSession}
        aria-label="取消会话限定" onClick={()=>filter({relatedSession:undefined})}>当前会话<Icon name="X" size={13}/></button>}
      <div className="rd-search">
        <Icon name="Search"/>
        <input type="search" ref={search} aria-label="搜索审计记录" placeholder="操作者、对象、问答、SQL 或关联 ID"
          value={query.search} maxLength={100} onChange={e=>filter({search:e.target.value,relatedSession:undefined})}/>
        {query.search && <button type="button" aria-label="清空搜索" onClick={()=>{filter({search:'',relatedSession:undefined});search.current?.focus()}}>
          <Icon name="X" size={14}/></button>}
      </div>
      <button className="rd-btn" type="button" aria-label="刷新审计记录" title="刷新" onClick={()=>filter({offset:query.offset})}>
        <Icon name="RotateCw"/>
      </button>
      <ExportButtons binding={props.binding}/>
    </div>
    <div ref={scroll} className="rd-list rd-scroll rd-audit-list" aria-busy={loading}>
      <table className="rd-events" aria-label="安全审计记录">
        <thead><tr>
          <th>时间</th><th>操作者</th><th>操作</th><th>对象</th><th>来源</th><th>结果</th>
        </tr></thead>
        <tbody>{page?.rows.map(row=><tr key={row.id}
          {...rowAction('查看操作详情 '+stamp(row.at)+' '+actor(row)+' '+row.label,trigger=>{trigger.focus();inspect(row.id)})}>
          <td title={stamp(row.at)}>{stamp(row.at)}</td>
          <td title={actor(row)}>{actor(row)}{row.actorType==='agent' && <small>智能体</small>}</td>
          <td title={row.label}>{row.label}</td>
          <td>{targetType(row)}</td>
          <td title={row.source}>{row.source}</td>
          <td data-result={row.outcome}><Outcome entry={row}/></td>
        </tr>)}</tbody>
      </table>
      {loading ? <div className="rd-skeleton" role="status" aria-label="正在读取审计记录"/> :
        !page ? <Empty>审计记录加载失败</Empty> : !page.rows.length && <Empty>暂无匹配的审计记录</Empty>}
    </div>
    {page && <Pager label="审计记录分页" count={page.count} query={query} filter={filter}/>}
    {id && <Inspector {...props} id={id} close={()=>inspect(undefined)} locate={(value,relatedSession)=>{
      inspect(undefined)
      filter({category:'',result:'',actorType:'',days:0,search:value,relatedSession})
      search.current?.focus()
    }}/>}
  </>
}
