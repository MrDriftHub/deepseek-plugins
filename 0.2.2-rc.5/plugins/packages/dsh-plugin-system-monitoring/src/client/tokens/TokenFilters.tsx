import {useEffect,useMemo,useState} from 'react'
import type {Bootstrap,Service,TokenPeriod,TokenReport} from '../transport/api'
import {day} from '../../inspect.js'
import {Pick} from '../components/Controls'

const modes=['近期','月度','年度'] as const
type Mode=typeof modes[number]
const calendarDate=(dayNo:number)=>new Date(dayNo*86400000)
const numbers=(count:number)=>Array.from({length:count},(_,i)=>i+1)

export function useTokenReport(service:Service,state?:Bootstrap) {
  const [mode,setMode]=useState<Mode>('近期')
  const [model,setModel]=useState('')
  const [days,setDays]=useState(14)
  const [chosenYear,setYear]=useState<number>()
  const [chosenMonth,setMonth]=useState<number>()
  const [result,setResult]=useState<{state:Bootstrap;period:TokenPeriod;data?:TokenReport;error?:string}>()
  const previous=result?.state===state?result?.data:undefined
  const today=calendarDate(previous?.today??day(Date.now()))
  const thisYear=today.getUTCFullYear()
  const year=chosenYear??thisYear
  const lastMonth=year===thisYear?today.getUTCMonth()+1:12
  const month=Math.min(chosenMonth??lastMonth,lastMonth)
  const firstYear=previous?calendarDate(previous.firstDay).getUTCFullYear():year
  const years=numbers(thisYear-Math.min(firstYear,year)+1).map(n=>thisYear-n+1)
  const period=useMemo<TokenPeriod>(()=>mode==='近期'?days:mode==='年度'?{year}:{year,month},[mode,year,month,days])

  useEffect(()=>{
    if (!state) {
      setResult(undefined)
      setMode('近期')
      setDays(14)
      setYear(undefined)
      setMonth(undefined)
      return
    }
    const controller=new AbortController()
    const {signal}=controller
    let timer:number
    const run=async()=>{
      if (!document.hidden) {
        try {
          const data=await service.tokens(state,period,signal)
          if (!signal.aborted) setResult({state,period,data})
        } catch (e) {
          if (!signal.aborted) setResult({state,period,error:e instanceof Error && e.name==='Error'?e.message:'词元用量读取失败'})
        }
      }
      if (!signal.aborted) timer=window.setTimeout(run,30000)
    }
    void run()
    return ()=>{controller.abort();clearTimeout(timer)}
  },[service,state,period])

  const active=result?.state===state && result?.period===period?result:undefined
  const models=[...new Set(previous?.daily.map(row=>row.model))].sort()
  if (model && !models.includes(model)) models.push(model)
  function changeMode(next:Mode) {
    if (next===mode) return
    if (next==='月度') {
      // Direct entry follows the server's current month, including a change of year.
      setYear(undefined)
      setMonth(undefined)
    }
    setMode(next)
  }
  function selectMonth(m:number) {
    if (m<1 || m>lastMonth) return
    setMode('月度')
    setYear(year)
    setMonth(m)
  }
  return {data:active?.data,error:active?.error,period,mode,changeMode,year,years,setYear,month,lastMonth,
    selectMonth,days,setDays,model,models,setModel}
}

export function TokenFilters(p:ReturnType<typeof useTokenReport>) {
  return <div className="rd-period">
    <div className="rd-token-switch" role="group" aria-label="统计维度">
      {modes.map(mode=><button key={mode} type="button" data-month={mode==='月度'||undefined}
        aria-pressed={p.mode===mode} onClick={()=>p.changeMode(mode)}>{mode}</button>)}
    </div>
    {p.mode==='近期'
      ? <Pick name="统计时间" icon="CalendarDays" options={[1,7,14,30,90]} value={p.days}
          format={n=>n===1?'今天':'近 '+n+' 天'} change={p.setDays}/>
      : <Pick name="年份" icon="CalendarDays" options={p.years} value={p.year} change={p.setYear} format={y=>y+' 年'}/>}
    {p.mode==='月度' && <Pick name="月份" value={p.month} options={numbers(p.lastMonth)}
      change={p.selectMonth} format={n=>n+' 月'}/>}
    <Pick name="模型" icon="Layers" options={['',...p.models]} format={s=>s || '全部模型'}
      value={p.model} change={p.setModel}/>
  </div>
}
