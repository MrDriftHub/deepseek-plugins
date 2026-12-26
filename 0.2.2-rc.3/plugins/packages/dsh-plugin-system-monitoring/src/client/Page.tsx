import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { defaults,emptyLog,type Access,type Bootstrap,type Data,type HitQuery,type Query,type Service,type Settings } from './transport/api'
import { Analysis, type OpenHits } from './dashboard/Board'
import { Board } from './dashboard/Dashboard'
import { Platform } from './dashboard/Platform'
import { Tokens } from './tokens/Tokens'
import { TokenFilters, useTokenReport } from './tokens/TokenFilters'
import { HitRecords } from './records/HitRecords'
import { applyTab, changedTabs, type ConfigSection } from './settings/preferences'
import { Preferences } from './settings/Settings'
import { ExceptionDetail,Exceptions } from '../exceptions/client/Exceptions'
import { Evidence,useRowDetail } from './records/Evidence'
import { date,Icon,Pick } from './components/Controls'

import { pages } from '../permissions.js'
import { Audit } from '../audit/client/Audit'
import { Trajectory } from '../trajectory/Trajectory'

type Tab = '请求监控'|'关键词监控' | '监控概览'|'词元监控'|'用户分析'|'服务器性能'|'服务性能'|'异常监控'|'安全审计'|'轨迹跟踪'|'设置'
const subpages:Partial<Record<Tab,string[]>>={
  请求监控:['调用统计','维度分析'],
  关键词监控:['命中统计','全局规则'],
}
export function Launcher(){ return <Icon name="Activity"/> }
export function Page({service,revision,t,access}:{service:Service;revision:string;access:Access;t:(s:'title')=>string}) {
  return <Diagnostics key={revision} access={access} service={service} title={t('title')}/>
}

function Diagnostics({service,title,access}:{service:Service;title:string;access:Access}) {
  const tabs=access.tabs.map(key=>pages[key as keyof typeof pages] as Tab)
  const root=useRef<HTMLElement>(null)
  const body=useRef<HTMLDivElement>(null)
  const panelId=useId()
  const navigation=useRef<HTMLDivElement>(null)
  const [state,setState]=useState<Bootstrap>()
  const [tab,setTab]=useState<Tab>(tabs[0])
  const [auditLookup,setAuditLookup]=useState('')
  const [sub,setSub]=useState(0)
  const options=subpages[tab]
  const platform=tab==='监控概览' || tab==='用户分析' || tab==='服务器性能' || tab==='服务性能'
  const section=tab==='设置' ? '设置' : tab==='关键词监控' && sub?'关键词':undefined
  const analysis=tab==='关键词监控' || (tab==='请求监控' && sub===1)
  const performanceTab=tab==='服务器性能' || tab==='服务性能'
  const [dim,setDim]=useState('工具')
  const [callDim,setCallDim]=useState('监测范围')
  const [errorDim,setErrorDim]=useState('监测范围')
  const [expanded,setExpanded]=useState(false)
  const [query,setQuery]=useState(defaults)
  const tokenTab=tab==='词元监控'
  const independent=tab==='安全审计' || tab==='轨迹跟踪'
  const tokens=useTokenReport(service,tokenTab && state?.connected?state:undefined)
  const [hits,setHits]=useState<HitQuery>()
  const previous=useRef<{trigger:HTMLElement;scrollTop:number}|null>(null)
  const openHits:OpenHits=(group,trigger,selectedDay=0)=>{
    previous.current={trigger,scrollTop:body.current?.scrollTop??0}
    setHits({days:query.days,flow:query.flow,group,selectedDay,offset:0,pageSize:50})
    setError('')
  }
  useLayoutEffect(()=>{
    if (hits || !previous.current) return
    const {trigger,scrollTop}=previous.current
    previous.current=null
    if (trigger.isConnected && body.current) {
      body.current.scrollTop=scrollTop
      trigger.focus({preventScroll:true})
    }
  },[hits])
  const {detail,open:openDetail,close:closeDetail}=useRowDetail(hits??query)
  const [draft,setDraft]=useState<Settings>()
  const [result,setResult]=useState<{query:Query;data:Data}>()
  const data=result?.query===query?result.data:undefined
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const saving=useRef(false)
  const [refresh,reload]=useState(0)
  const changed=!!(state?.value && draft && changedTabs(state.value,draft).设置)
  const ruleNames=state?.groups.slice() ?? []
  if (hits?.group && !ruleNames.includes(hits.group)) ruleNames.push(hits.group)
  function accept(next:Bootstrap) {
    setState(next)
    // A renamed or deleted group must not leave an invisible filter behind.
    setQuery(q=>q.group && !next.groups.includes(q.group)
      ? {...q,group:'',offset:0} : q)
  }
  function go(page:Tab,index=0,lookup='') {
    if (busy || !tabs.includes(page)) return
    setAuditLookup(lookup)
    previous.current=null
    setHits(undefined)
    setTab(page)
    setSub(index)
    setNotice('')
    if (state) setError('')
    setQuery(q=>({...q,...emptyLog}))
    if (body.current) body.current.scrollTop=0
  }
  useEffect(()=>{
    const bar=navigation.current
    if (bar && bar.scrollWidth>bar.clientWidth) {
      bar.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'})
    }
  },[tab])
  function filter(patch:Partial<Query>) { setQuery(q=>({...q,offset:0,...patch})) }
  const filterHits=useCallback((patch:Partial<HitQuery>)=>{
    setHits(q=>q && {...q,offset:0,until:undefined,...patch})
  },[])
  const showingHits=!!hits
  useEffect(()=>{
    const controller=new AbortController()
    void service.init(controller.signal).then(s=>{
      if (!controller.signal.aborted) { accept(s);setDraft(s.value);setError('');setNotice('') }
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[service,refresh])
  useEffect(()=>{
    if (!state || independent || section || showingHits || platform || tokenTab) return
    setError('')
    const controller = new AbortController()
    const {signal}=controller
    const paused=()=>!!root.current?.querySelector('.rd-detail,dialog[open]')
    const run=()=>service.read(state,query,signal,tab==='异常监控'?'failures':'charts').then(data=>{
      if (signal.aborted || paused()) return
      if (query.offset && query.offset>=data.count) {
        const last = Math.max(0,Math.ceil(data.count/query.pageSize)-1)
        filter({offset:last*query.pageSize})
        return
      }
      setResult({query,data})
      setError('')
    }).catch(e=>{if(!signal.aborted && !paused())setError(e.message)})
    const start=window.setTimeout(run,query.search && !query.offset?220:0)
    const timer=window.setInterval(()=>{if(!document.hidden && !query.offset && !paused())void run()},30000)
    return ()=>{controller.abort();clearTimeout(start);clearInterval(timer)}
  },[service,state,query,tab,section,showingHits,platform,tokenTab,independent])
  useEffect(()=>{
    const panel=root.current!
    const size=()=>{panel.dataset.size=panel.clientWidth<600?'small':panel.clientWidth<940?'medium':panel.clientWidth<1080?'compact':'wide'}
    const observer=new ResizeObserver(size)
    observer.observe(panel); size()
    return ()=>observer.disconnect()
  },[])
  async function save(target:ConfigSection,edited:Settings):Promise<string|undefined>{
    if(!draft || !state?.value || !state.connected) return '监控服务暂不可用'
    if (!state.editable) return '当前配置为只读'
    if(busy || saving.current) return '正在保存，请稍后再试'
    saving.current=true
    setBusy(true)
    try {
      const saved=await service.save(state,applyTab(state.value,edited,target),target==='关键词'?'keywords':'settings')
      accept(saved)
      setDraft(applyTab(draft,saved.value,target))
      setError('')
    } catch(e){
      return e instanceof Error && e.name==='Error' && e.message ? e.message : '保存失败，请稍后重试'
    } finally {
      saving.current=false
      setBusy(false)
    }
  }
  const days=Array.from({length:query.days},(_,i)=>(data?.today??0)-query.days+1+i)
  return <section className={'rd-panel'+(expanded?' rd-expanded':'')} ref={root}
    onKeyDown={e=>{
      if(e.key!=='Escape' || e.currentTarget.querySelector('dialog[open]'))return
      if (detail) {e.preventDefault();closeDetail()}
      else if (hits) setHits(undefined)
      else setExpanded(false)
    }}>
    <header><h1>{title}</h1></header>
    <div className={section?'rd-nav rd-pref-nav':'rd-nav'}>
      <div ref={navigation} className="rd-tabs" role="tablist" aria-label={title}>
        {tabs.map((name,i)=><button key={name} type="button" role="tab" id={panelId+'-'+name}
          aria-selected={tab===name} aria-controls={panelId} tabIndex={tab===name?0:-1}
          disabled={busy} onClick={()=>go(name)} onKeyDown={e=>{
            const next = e.key==='ArrowRight' ? (i+1)%tabs.length
              : e.key==='ArrowLeft' ? (i+tabs.length-1)%tabs.length
              : e.key==='Home' ? 0 : e.key==='End' ? tabs.length-1 : -1
            if (next<0) return
            e.preventDefault()
            go(tabs[next])
            navigation.current?.querySelectorAll('button')[next]?.focus()
          }}>
          {name}
        </button>)}
      </div>
      {!section && !independent && <div className="rd-filters">
        {!platform && !tokenTab && <Pick name="关键词分组" format={s=>s || (ruleNames.includes('全部关键词组')?'全部（不限分组）':'全部关键词组')} icon="Layers" options={['',...ruleNames]}
          value={hits?.group??query.group} change={group=>hits?filterHits({group}):filter({group})}/>}
        {!performanceTab && !tokenTab && <Pick name="统计时间" icon="CalendarDays" options={hits?.selectedDay?[0,1,7,14,30,90]:[1,7,14,30,90]}
          format={d=>d===0 && hits?.selectedDay?date(hits.selectedDay):d===1?'今天':'近 '+d+' 天'}
          value={hits?.selectedDay?0:hits?.days??query.days}
          change={days=>{if(days)hits?filterHits({days,selectedDay:0}):filter({days})}}/>}
        <button aria-label={expanded?'退出全屏':'全屏'} onClick={()=>setExpanded(!expanded)}><Icon name={expanded?'Minimize':'Maximize'}/></button>
      </div>}
    </div>
    {tokenTab && state?.connected && <TokenFilters {...tokens}/>}
    {options && !hits && <div className="rd-dims rd-subnav" role="group" aria-label={tab}>
      {options.map((label,index)=><button key={label} type="button" disabled={busy}
        aria-pressed={sub===index} onClick={()=>go(tab,index)}>{label}</button>)}
    </div>}
    <div ref={body} role="tabpanel" id={panelId} aria-labelledby={panelId+'-'+tab}
      className={independent || tab==='异常监控' || hits?'rd-body rd-log-view':'rd-body'}>
      {error && <div role="alert">{error} <button className="rd-link" onClick={()=>reload(x=>x+1)}>刷新</button></div>}
      {!error && (!state || (!data && !independent && !section && !platform && !tokenTab && !showingHits && tab!=='异常监控')) && <div className="rd-skeleton" role="status" aria-label="正在读取"/>}
      {state && !section && !state.connected && <div className="rd-alert">监控服务暂不可用</div>}
      {tab==='安全审计' && state?.connected && access.audit &&
        <Audit binding={state.key} lookup={auditLookup}/>}
      {tab==='轨迹跟踪' && state?.connected && access.trajectory &&
        <Trajectory binding={state.key}/>}
      {platform && state?.connected && <Platform key={tab} tab={tab} state={state} service={service} days={query.days}/>}
      {tokenTab && state?.connected && (tokens.error
        ? <div className="rd-empty" role="alert">{tokens.error}</div>
        : <Tokens data={tokens.data} model={tokens.model} period={tokens.period}
          selectMonth={month=>{
            tokens.selectMonth(month)
            if (body.current) body.current.scrollTop=0
            root.current?.querySelector<HTMLButtonElement>('.rd-period [data-month]')?.focus({preventScroll:true})
          }}/>)}
      {state && draft && access.edit && <Preferences section={section} editable={access.edit && state.editable} busy={busy} changed={changed}
        value={draft} change={value=>{setDraft(value);setNotice('')}}
        connected={state.connected} notice={notice}
        saveRules={rules=>save('关键词',{...draft,rules})}
        saveSettings={async()=>setNotice(await save('设置',draft) || '已保存')}
      />}
      {data && tab==='请求监控' && !sub && <Board data={data} days={days}
        group={query.group} callDim={callDim} setCallDim={setCallDim} errorDim={errorDim} setErrorDim={setErrorDim}/>}
      {data && analysis && !section && <Analysis keywordOnly={tab==='关键词监控'} data={data} days={days} dim={tab==='关键词监控'?'关键词':dim} select={setDim}
        group={query.group} rules={ruleNames} open={openHits} hidden={showingHits}/>}
      {state && hits && <HitRecords service={service} state={state} query={hits} change={filterHits}
        close={()=>setHits(undefined)} hidden={!!detail} open={access.raw?openDetail:undefined}/>}
      {state && tab==='异常监控' && <Exceptions data={data} count={result?.data.count??0} failed={!!error}
        query={query} filter={filter} hidden={!!detail} open={access.raw?openDetail:undefined}/>}
      {state && access.raw && detail && ('code' in detail?
        <ExceptionDetail row={detail} service={service} state={state} close={closeDetail}
          audit={access.audit?key=>go('安全审计',0,key):undefined}/>:
        <Evidence row={detail} service={service} state={state} close={closeDetail}/>)}
    </div>
  </section>
}
