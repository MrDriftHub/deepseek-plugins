import { useEffect, useState } from 'react'
import type { Bootstrap, PlatformData, PlatformDay, Service } from '../transport/api'
import { duration, Empty, fmt, pct, Pick, time } from '../components/Controls'
import { Lines } from './Dashboard'
import { Stats } from './Stats'
import type { Series } from './trendData'

type PlatformTab = '监控概览'|'用户分析'|'服务器性能'|'服务性能'
type SampleKey = Exclude<keyof PlatformData['history'][number],'slot'>
const choices=['活跃用户','调用趋势','命中与异常']
const metrics=['CPU','内存','磁盘','网络']
const windows=[1,24,168]
const period=(hours:number)=>hours===1?'近 60 分钟':hours===24?'近 24 小时':'近 7 天'
const mb=1024*1024, gb=1024*mb
const bytes=(value?:number|null)=>value==null?'—':value>=gb?(value/gb).toFixed(1)+' GiB':fmt(Math.round(value/mb))+' MiB'
const cpu=(value?:number|null)=>value==null?'—':value.toFixed(1)+'%'
const count=(n?:number|null)=>n==null?'—':fmt(n)

function Plot({title,note,days,series,unit,stamp,empty='暂无样本'}:{
  title:string;note:string;days:number[];series:Series[];unit:string;stamp?:(value:number)=>string;empty?:string
}) {
  return <section className="rd-card">
    <div className="rd-line"><h2>{title}</h2><small>{note}</small></div>
    {series.some(s=>s.values.some(v=>v!==null))?
      <Lines title={title} days={days} series={series} stamp={stamp} totals={false} unit={unit}/>:
      <Empty>{empty}</Empty>}
  </section>
}

function Activity({data,days,kind,select,analysis}:{
  data:PlatformData;days:number;kind:string;select:(s:string)=>void;analysis:boolean
}) {
  const dates=Array.from({length:days},(_,i)=>data.today-days+i+1)
  const map=new Map(data.daily.map(row=>[row.day,row]))
  const amount=(key:keyof PlatformDay)=>data.daily.reduce((sum,row)=>sum+row[key],0)
  function series(key:keyof PlatformDay,name:string,color:string,read?:(row:PlatformDay)=>number|null):Series {
    const values=dates.map(d=>{
      const row=map.get(d)
      if (!row || ((key==='input' || key==='output') && !row.reported)) return null
      return read?read(row):row[key]
    })
    return {name,color:'var(--'+color+')',values,total:key==='active'?data.active:amount(key)}
  }
  const models=amount('model'),web=amount('web'),errors=amount('requestErrors')
  const active=series('active','每日活跃','blue')
  const calls=[series('model','模型','blue'),series('web','浏览器','amber')]
  if (analysis) {
    const timed=amount('requestTimed')
    const rate=series('requestErrors','请求异常率','rd-error',r=>
      r.model+r.web ? 100*r.requestErrors/(r.model+r.web) : null)
    const latency=series('requestMs','平均耗时','purple',r=>r.requestTimed?r.requestMs/r.requestTimed:null)
    return <>
      <Stats items={[
        ['Users','活跃用户',fmt(data.active)],['Send','请求总量',fmt(models+web)],
        ['FileWarning','请求异常率',pct(errors,models+web)],['Timer','平均耗时',duration(timed?amount('requestMs')/timed:null)],
      ]}/>
      <div className="rd-bottom">
        <Plot title="活跃用户" note="按天去重" series={[active]} days={dates} unit="人"/>
        <Plot title="请求量" note="每日次数" series={calls} days={dates} unit="次"/>
      </div>
      <div className="rd-bottom">
        <Plot title="异常率" note="模型与浏览器请求 · %" series={[rate]} days={dates} unit="%"/>
        <Plot title="响应耗时" note="已计时请求 · ms" series={[latency]} days={dates} unit="ms"/>
      </div>
    </>
  }
  const reported=amount('reported')
  const rows=kind==='活跃用户'?[active]:kind==='调用趋势'?calls:
    [series('hits','关键词命中','green'),series('requestErrors','请求异常','rd-error')]
  return <>
    <Stats items={[
      ['Users','活跃用户',fmt(data.active)],['Bot','模型请求',fmt(models)],['Globe','浏览器请求',fmt(web)],
      ['ScanText','关键词命中',fmt(amount('hits'))],['FileWarning','请求异常',fmt(errors)],
      ['Layers','Token 用量',reported?fmt(amount('input')+amount('output')):'—'],
    ]}/>
    <div className="rd-bottom">
      <section className="rd-card">
        <div className="rd-line"><h2>用户与调用</h2>
          <Pick name="用户与调用趋势" value={kind} options={choices} change={select}/>
        </div>
        {data.daily.length?<Lines key={kind} title={kind} days={dates} series={rows}
          unit={kind==='活跃用户'?'人':'次'} totals={kind!=='活跃用户'}/>:<Empty>暂无调用记录</Empty>}
      </section>
      <section className="rd-card">
        <div className="rd-line"><h2>Token 用量</h2>
          {models>0 && <small>{fmt(reported)} / {fmt(models)} 次模型请求已上报</small>}
        </div>
        {reported?<Lines title="Token 用量" unit="" days={dates}
          series={[series('input','输入','blue'),series('output','输出','green')]}/>:
          <Empty>{models?'模型未上报 Token 用量':'暂无模型请求'}</Empty>}
      </section>
    </div>
  </>
}

function Resources({data,hours,select,kind,setKind,tab}:{
  data:PlatformData;hours:number;select:(n:number)=>void;kind:string;setKind:(s:string)=>void;tab:PlatformTab
}) {
  const {latest:m,minute,step}=data
  const days=Array.from({length:hours*60/step},(_,i)=>minute-hours*60+step*(i+1))
  const slots=new Map(data.history.map(row=>[minute-row.slot*step,row]))
  const stamp=(t:number)=>hours===1?time(t*60000).slice(-5):time(t*60000)
  function series(key:SampleKey,name:string,color:string,divisor=1):Series {
    const values=days.map(t=>{
      const n=slots.get(t)?.[key]
      return n==null?null:n/divisor
    })
    return {name,color:'var(--'+color+')',values,total:0}
  }
  const last=m && <small>{minute-m.minute>2?'采样延迟 · ':''}{time(m.minute*60000)}</small>
  const windowPick=<Pick name="资源时段" options={windows} value={hours} change={select} format={period}/>
  const sampling=step===1?'每分钟采样':step+' 分钟均值'
  const service=tab==='服务性能'
  const loss=tab==='服务性能' && m && <small role="status">
    监控写入{!service && '待处理 '+count(m.pending)+' · '}
    <span className={m.failed || m.dropped?'rd-loss':''}>本次运行丢弃 {fmt(m.dropped)} · 失败 {fmt(m.failed)}</span>
  </small>
  const header=<div className="rd-line rd-sample-range">
    <div className="rd-heading">
      {last}<small>{sampling}{service && step>1?' · 并发峰值取最大值':''}</small>
    </div>
    {windowPick}
  </div>
  const timeline={days,stamp}
  if (service) return <>
    {header}
    <div className="rd-bottom">
      <Plot {...timeline} title="模型请求并发" unit="个" note="当前进程 · 模型流"
        series={[series('inflight','在途','blue'),series('peak','峰值','purple')]}/>
      <Plot {...timeline} title="平均响应耗时" unit="ms" note="已结束的模型请求 · ms"
        series={[series('latency','平均耗时','green')]} empty="暂无已计时的模型请求"/>
    </div>
    <div className="rd-bottom">
      <Plot {...timeline} title="共享数据库连接池" unit="个" note="连接数与等待数"
        series={[series('poolTotal','总连接','blue'),series('poolIdle','空闲','green'),series('poolWaiting','等待','amber')]}/>
      <Plot {...timeline} title="监控写入积压" unit="条" note={'当前待处理 '+count(m?.pending)}
        series={[series('pending','待处理','amber')]}/>
    </div>
    <div className="rd-line rd-sampling"><small>响应耗时包含失败请求，排除取消</small>{loss}</div>
  </>
  const speed=Math.max(...data.history.map(r=>Math.max(r.netRx??0,r.netTx??0)),0)
  const divisor=speed>=mb?mb:speed>=1024?1024:1
  const speedUnit=divisor===mb?'MiB/s':divisor===1024?'KiB/s':'B/s'
  function resource(name:string) {
    switch(name) {
      case '内存': return {unit:'MiB',note:'单位 MiB',series:[
        series('containerMemory','容器','blue',mb),series('processRss','进程 RSS','green',mb)]}
      case '磁盘': return {unit:'GiB',note:m?.diskTotal?'总容量 '+bytes(m.diskTotal):'单位 GiB',
        series:[series('diskAvailable','数据盘可用','green',gb)]}
      case '网络': return {unit:speedUnit,note:'单位 '+speedUnit,series:[
        series('netRx','接收','blue',divisor),series('netTx','发送','purple',divisor)]}
      default: return {unit:'%',note:'单核为 100%',series:[
        series('containerCpu','容器','blue'),series('processCpu','DSH 进程','green')]}
    }
  }
  if (tab==='服务器性能') return <>
    {header}
    <div className="rd-bottom">
      <Plot {...timeline} title="CPU 使用率" {...resource('CPU')}/>
      <Plot {...timeline} title="内存占用" {...resource('内存')}/>
    </div>
    <div className="rd-bottom">
      <Plot {...timeline} title="磁盘空间" {...resource('磁盘')}/>
      <Plot {...timeline} title="网络流量" {...resource('网络')}/>
    </div>
  </>
  const {unit,note,series:all}=resource(kind)
  const rows=all.filter(s=>s.values.some(n=>n!==null))
  const items=[
    ['容器 CPU',cpu(m?.containerCpu),m?.cpuLimit?fmt(m.cpuLimit)+' 核配额':''],
    ['容器内存',bytes(m?.containerMemory),m?.memoryLimit?'上限 '+bytes(m.memoryLimit):''],
    ['进程 CPU',cpu(m?.processCpu),''],['进程内存',bytes(m?.processRss),'RSS'],
    ['数据盘可用',bytes(m?.diskAvailable),''],
  ]
  return <section className="rd-card rd-resources">
    <div className="rd-line">
      <div className="rd-heading"><h2>服务器资源</h2>{last}</div>
      <div className="rd-filters">
        <Pick name="资源指标" options={metrics} value={kind} change={setKind}/>
        {windowPick}
      </div>
    </div>
    {m && <div className="rd-readings">{items.map(([name,value,note])=><div key={name}>
      <small>{name}</small><strong>{value}</strong>{note && <small>{note}</small>}
    </div>)}</div>}
    {rows.length?<Lines title={kind} key={kind+hours} days={days} series={rows} stamp={stamp} totals={false} unit={unit}/>:
      <Empty>{m && kind==='CPU' && data.history.length===1?'正在采集 CPU 基线':'暂无资源样本'}</Empty>}
    <div className="rd-line rd-sampling"><small>{sampling} · {note}</small>
      {loss}
    </div>
  </section>
}

export function Platform({state,service,days,tab}:{state:Bootstrap;service:Service;days:number;tab:PlatformTab}) {
  const [hours,select]=useState(1)
  const [kind,setKind]=useState(metrics[0])
  const [trend,setTrend]=useState(choices[0])
  const [result,receive]=useState<{data:PlatformData;days:number;hours:number;state:Bootstrap}>()
  const [error,fail]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    let timer:number
    fail('')
    async function run() {
      try {
        if (!document.hidden) {
          const data=await service.platform(state,days,hours,signal,{'监控概览':'dashboard','用户分析':'users','服务器性能':'server','服务性能':'service'}[tab])
          if (!signal.aborted) {receive({data,days,hours,state});fail('')}
        }
      } catch (e) {
        if (!signal.aborted) {receive(undefined);fail(e instanceof Error && e.name==='Error'?e.message:'全服数据读取失败')}
      }
      if (!signal.aborted) timer=window.setTimeout(run,30000)
    }
    void run()
    return ()=>{controller.abort();clearTimeout(timer)}
  },[service,state,days,hours,tab])
  if (error) return <div className="rd-empty" role="alert">{error}</div>
  if (!result || result.state!==state || result.days!==days || result.hours!==hours)
    return <div className="rd-skeleton" role="status" aria-label="正在读取全服数据"/>
  return <div className="rd-board rd-platform" data-view={tab}>
    {(tab==='监控概览'||tab==='用户分析') &&
      <Activity data={result.data} days={days} kind={trend} select={setTrend} analysis={tab==='用户分析'}/>}
    {tab!=='用户分析' && result.data.history &&
      <Resources key={tab} data={result.data} hours={hours} select={select} kind={kind} setKind={setKind} tab={tab}/>}
  </div>
}
