import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Empty,Icon} from '../client/components/Controls'
import {rowAction} from '../client/records/Evidence'
import {Pager} from '../client/components/Pager'
import {list,download,type ListQuery,type Page,type Thread} from './api'
import {Ledger} from './LedgerView'
import {Highlight,time} from './text'

const user=(thread:Thread)=>thread.displayName || thread.username || thread.accountId

function usePage<T,Q>(query:Q,load:(signal:AbortSignal)=>Promise<Page<T>>) {
  const [state,set]=useState<{query:Q;result?:Page<T>}>()
  useEffect(()=>{
    const controller=new AbortController()
    load(controller.signal).then(result=>{
      if (!controller.signal.aborted) set({query,result})
    },()=>{
      if (!controller.signal.aborted) set({query})
    })
    return ()=>controller.abort()
  },[query])
  return state?.query===query?state:undefined
}

function Loading() {
  return <div className="rd-skeleton" aria-label="正在读取聊天记录" role="status"/>
}

type DetailProps={binding:string;thread:Thread;term:string;back:()=>void}
function ThreadView({binding,thread,term,back}:DetailProps) {
  const [revision,refresh]=useState(0)
  const [busy,setBusy]=useState(false)
  const [notice,showNotice]=useState('')
  const exportRequest=useRef<AbortController>()
  const close=useRef<HTMLButtonElement>(null)
  useLayoutEffect(()=>{close.current?.focus({preventScroll:true})},[])
  useEffect(()=>()=>exportRequest.current?.abort(),[])
  useEffect(()=>{
    if (!notice) return
    const timer=window.setTimeout(()=>showNotice(''),2600)
    return ()=>clearTimeout(timer)
  },[notice])
  async function save() {
    if (busy) return
    const controller=new AbortController()
    exportRequest.current=controller
    setBusy(true)
    try { await download(binding,thread.id,controller.signal) }
    catch { if (!controller.signal.aborted) showNotice('下载失败') }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }
  return <section className="rd-trace" aria-label="轨迹详情" onKeyDown={event=>{
    if (event.key==='Escape' && !event.defaultPrevented) {event.preventDefault();event.stopPropagation();back()}
  }}>
    <div className="rd-trace-bar">
      <button className="rd-btn" ref={close} onClick={back}><Icon name="ArrowLeft"/>返回</button>
      <button className="rd-btn" onClick={()=>refresh(v=>v+1)} aria-label="刷新轨迹" title="刷新">
        <Icon name="RotateCw"/>
      </button>
      <button className="rd-btn" onClick={save} disabled={busy} title="下载聊天及轨迹" aria-label="下载聊天及轨迹">
        <Icon name="Download"/>下载
      </button>
    </div>
    {notice && <div className="rd-trace-notice" role="status">{notice}</div>}
    <Ledger key={revision} binding={binding} thread={thread} term={term}/>
  </section>
}

function Threads({binding}:{binding:string}) {
  const [input,edit]=useState('')
  const [query,set]=useState<ListQuery>({search:'',offset:0,pageSize:50})
  const [thread,open]=useState<Thread>()
  const previous=useRef<HTMLTableRowElement>()
  const searchInput=useRef<HTMLInputElement>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const page=usePage(query,signal=>list(binding,query,signal))
  useLayoutEffect(()=>{
    if (!thread && previous.current) {
      previous.current.focus({preventScroll:true})
      previous.current=undefined
    }
  },[thread])
  useLayoutEffect(()=>{if (scroll.current) scroll.current.scrollTop=0},[query])
  useEffect(()=>{
    const search=input.trim()
    if (search===query.search) return
    const timer=window.setTimeout(()=>set(before=>({...before,search,offset:0})),320)
    return ()=>clearTimeout(timer)
  },[input,query.search])
  return <>
    <section className="rd-trace" hidden={!!thread} aria-label="聊天线程">
      <form className="rd-trace-bar" role="search" onSubmit={event=>{
        event.preventDefault()
        set({...query,search:input.trim(),offset:0})
      }}>
        <div className="rd-search">
          <Icon name="Search"/>
          <input type="search" ref={searchInput} value={input} maxLength={128} aria-label="搜索聊天" autoComplete="off"
            placeholder="搜索用户、聊天标题、线程 ID 或正文" onChange={event=>edit(event.target.value)}/>
          {input && <button type="button" aria-label="清空搜索" onClick={()=>{edit(''); searchInput.current?.focus()}}>
            <Icon name="X" size={14}/></button>}
        </div>
        <button type="button" className="rd-btn" aria-label="刷新聊天列表" title="刷新" onClick={()=>set({...query})}>
          <Icon name="RotateCw"/>
        </button>
      </form>
      <div className="rd-scroll rd-list" ref={scroll} aria-busy={!page}>
        <table className="rd-events" aria-label="聊天线程">
          <thead><tr><th>聊天线程</th><th>用户</th><th>类型</th><th>最近活动</th></tr></thead>
          <tbody>{page?.result?.rows.map(item=><tr key={item.id} {...rowAction('查看 '+item.title,trigger=>{
            previous.current=trigger
            open(item)
          })}>
            <td title={item.title}><Highlight text={item.title} term={query.search}/>
              {item.match && <small><Highlight text={item.match} term={query.search}/></small>}
            </td>
            <td title={item.username || item.accountId}><Highlight text={user(item)} term={query.search}/>
              {item.username && item.displayName && item.displayName!==item.username &&
                <small><Highlight text={item.username} term={query.search}/></small>}
            </td>
            <td>{item.ordinary?'普通对话':'工作区对话'}</td>
            <td>{time(item.updated)}</td>
          </tr>)}</tbody>
        </table>
        {!page?<Loading/>:!page.result?<Empty>聊天列表读取失败</Empty>:!page.result.count &&
          <Empty>{query.search?'没有匹配的聊天':'暂无聊天记录'}</Empty>}
      </div>
      {page?.result && <Pager count={page.result.count} label="聊天线程分页" query={query} filter={patch=>set({...query,offset:0,...patch})}/>}
    </section>
    {thread && <ThreadView binding={binding} thread={thread} term={query.search} back={()=>open(undefined)}/>}
  </>
}

export function Trajectory({binding}:{binding:string}) {
  return <Threads key={binding} binding={binding}/>
}
