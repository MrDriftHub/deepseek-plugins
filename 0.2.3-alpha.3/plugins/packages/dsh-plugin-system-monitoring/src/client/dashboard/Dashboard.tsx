import {useId, useLayoutEffect, useRef, useState} from 'react'
import type {Data} from '../transport/api'
import {date,Empty,fmt,Icon,Pick} from '../components/Controls'
import {Stats} from './Stats'
import {breakdown,callDimensions,dimName,errorDimensions,overview,runs,scale,type Series} from './trendData'

const dash=[undefined,'5 4','10 4','2 4']

function Mark({x,y,color,index}:{x:number;y:number;color:string;index:number}) {
  if (!index) return <circle cx={x} cy={y} r={3} fill="var(--layer)" stroke={color} strokeWidth={1.8}/>
  if (index===3) return <path d={'M'+x+' '+(y-4)+'l4 7h-8Z'} fill={color}/>
  return <rect x={x-3} y={y-3} width={6} height={6} rx={1} fill={color}
    transform={index===1?'rotate(45 '+x+' '+y+')':undefined}/>
}

export function Lines({days,series,title,hero=false,unit='次',stamp=date,totals=true,format=fmt,
  onSelect,showValues=false,reference}:{
  days:number[];series:Series[];title:string;hero?:boolean;unit?:string;stamp?:(value:number)=>string;totals?:boolean
  format?:(value:number)=>string
  onSelect?:(value:number)=>void;showValues?:boolean;reference?:number
}) {
  const box=useRef<HTMLDivElement>(null)
  const fade=useId()
  const [size,setSize]=useState({w:480,h:180})
  const [hover,focus]=useState<number>()
  const [active,highlight]=useState<string>()
  useLayoutEffect(()=>{
    const el=box.current!
    const resize=()=>setSize({w:el.clientWidth,h:el.clientHeight})
    const observer=new ResizeObserver(resize)
    observer.observe(el)
    resize()
    return ()=>observer.disconnect()
  },[])
  const {w,h}=size
  const last=days.length-1
  const peak=Math.max(reference??0,...series.flatMap(s=>s.values.map(v=>v??0)))
  const {cap,ticks}=scale(Math.ceil(peak))
  const margin=Math.max(22,stamp(days[last]).length*3.4)
  const axis=Math.max(margin,...ticks.map(t=>format(t).length*7+12))
  // Keep full integers clear of the axis and of the neighbouring labels.
  const half=showValues?(fmt(Math.round(peak)).length+1)*3.5:0
  const labels=showValues && series.length===1 && w-axis-Math.max(margin,half)-half>=Math.max(1,last)*2*half
  const left=axis+(labels?half:0)
  const right=w-(hero?Math.max(35,fmt(cap).length*8+16):Math.max(margin,labels?half:0))
  const bottom=h-25,top=labels?24:14,step=(right-left)/Math.max(1,last)
  const x=(i:number)=>last?left+step*i:(left+right)/2
  const y=(n:number)=>bottom-(bottom-top)*n/cap
  const skip=Math.max(1,Math.ceil((onSelect?32:margin*2+2)/step))
  const nearest=(dx:number)=>step>0?Math.max(0,Math.min(last,Math.round((dx-left)/step))):last
  const valueText=(s:Series,i:number)=>s.values[i]==null?'无记录':fmt(s.values[i]!)+' '+unit
  const label=(i:number)=>stamp(days[i])+'　'+series.map(s=>s.name+' '+valueText(s,i)).join('　')
  const at=hover==null?undefined:Math.min(last,hover)
  const selected=series.find(s=>s.name===active)
  const shown=selected?[selected]:series
  const hint=title+'，按左右方向键查看'+(unit==='次'?'每日次数':'数据')+(onSelect?'，按回车或空格查看月份':'')
  return <>
    <div className="rd-line rd-plot-head">
      {hero && <div className="rd-heading"><h2>{title}</h2><small>每日次数</small></div>}
      <div className="rd-legend">
        {series.map((s,index)=>{
          const key=<>
            <svg width="22" height="12" aria-hidden="true">
              <line x1="0" x2="22" y1="6" y2="6" stroke={s.color} strokeWidth="2" strokeDasharray={dash[index]}/>
              <Mark x={11} y={6} color={s.color} index={index}/>
            </svg>
            <span>{s.name}</span>{totals && <b>{format(s.total)} {unit}</b>}
          </>
          if (series.length===1 && !totals) return <span key={s.name} className="rd-series-key">{key}</span>
          return <button key={s.name} type="button" title={totals?s.name+' '+fmt(s.total)+' '+unit:s.name}
            onPointerEnter={()=>highlight(s.name)} onPointerLeave={()=>highlight(undefined)}
            onFocus={()=>highlight(s.name)} onBlur={()=>highlight(undefined)}
            onClick={()=>highlight(s.name)}>{key}</button>
        })}
        {reference!==undefined && <span className="rd-reference">
          <svg width="22" height="12" aria-hidden="true">
            <line x1="0" x2="22" y1="6" y2="6" stroke="var(--purple)" strokeWidth="1.5" strokeDasharray={dash[1]}/>
          </svg>
          月内日均 <b>{fmt(Math.round(reference))}</b>
        </span>}
      </div>
    </div>
    <div ref={box} className="rd-trend" role="slider" tabIndex={0} aria-label={hint}
      aria-keyshortcuts={onSelect?'Enter Space':undefined}
      aria-valuemin={0} aria-valuemax={last} aria-valuenow={at??last} aria-valuetext={label(at??last)}
      onFocus={()=>focus(i=>i??last)} onBlur={()=>focus(undefined)} onPointerLeave={e=>{if(e.pointerType!=='touch')focus(undefined)}}
      onClick={e=>{
        if(!e.detail&&!e.clientX){onSelect?.(days[at??last]);return}
        const i=nearest(e.clientX-e.currentTarget.getBoundingClientRect().left)
        focus(i)
        onSelect?.(days[i])
      }}
      onPointerMove={e=>focus(nearest(e.clientX-e.currentTarget.getBoundingClientRect().left))}
      onKeyDown={e=>{
        const i=at??last
        if(onSelect && (e.key==='Enter' || e.key===' ')){
          e.preventDefault()
          onSelect(days[i])
          return
        }
        const next=e.key==='Home'?0:e.key==='End'?last:e.key==='ArrowLeft'||e.key==='ArrowDown'?i-1:
          e.key==='ArrowRight'||e.key==='ArrowUp'?i+1:null
        if(next===null)return
        e.preventDefault()
        focus(Math.max(0,Math.min(last,next)))
      }}>
      <svg width={w} height={h} aria-hidden="true">
        <defs><linearGradient id={fade} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={series[0].color} stopOpacity=".12"/><stop offset="1" stopColor={series[0].color} stopOpacity=".01"/>
        </linearGradient></defs>
        {ticks.map(n=><g key={n}>
          <line x1={axis} x2={right} y1={y(n)} y2={y(n)} stroke="var(--line)" opacity={n ? .55 : 1}/>
          <text x={axis-9} y={y(n)+4} textAnchor="end">{format(n)}</text>
        </g>)}
        {days.map((d,i)=>i===last || (i%skip===0 && last-i>=skip)?
          <text key={d} x={x(i)} y={h-4} textAnchor="middle">{stamp(d)}</text>:null)}
        {series.map(({name,values,color},index)=><g key={name} opacity={selected && active!==name ? .13 : 1}>
          {runs(values).map(run=>{
            if(run.length<2)return null
            const points=run.map(i=>x(i)+','+y(values[i]!)).join(' ')
            return <g key={run[0]}>
              {!index && <polygon points={x(run[0])+','+bottom+' '+points+' '+x(run[run.length-1])+','+bottom} fill={'url(#'+fade+')'}/>}
              <polyline points={points} stroke={color} strokeWidth={index?1.9:2.2} strokeDasharray={dash[index]}
                strokeLinecap="round" strokeLinejoin="round" fill="none"/>
            </g>
          })}
        </g>)}
        {reference!==undefined && <line x1={left} x2={right} y1={y(reference)} y2={y(reference)}
          stroke="var(--purple)" strokeWidth="1.5" strokeDasharray={dash[1]}/>}
        {at!==undefined && <line x1={x(at)} x2={x(at)} y1={top} y2={bottom} stroke="var(--sub)" strokeOpacity=".4"/>}
        {days.map((d,i)=>shown.map((s,k)=>{
          const n=s.values[i]
          if(n==null || shown.some((p,j)=>j<k && p.values[i]===n))return null
          if(step<15 && i!==at && i!==last && (s.values[i-1]!=null || s.values[i+1]!=null))return null
          const same=shown.some((p,j)=>j>k && p.values[i]===n)
          const color=same?'var(--sub)':s.color
          const endLabel=hero && i===last && !shown.some((p,j)=>j<k && p.values[i]!=null && Math.abs(y(p.values[i]!)-y(n))<15)
          // Lift a label above steep lines extending toward a higher adjacent point.
          const next=labels?Math.max(n,s.values[i-1]??n,s.values[i+1]??n):n
          return <g key={d+'-'+k}>
            {(i===last || at===i) && <circle cx={x(i)} cy={y(n)} r={7.5} fill={color} opacity=".12"/>}
            <Mark x={x(i)} y={y(n)} color={color} index={same?0:series.indexOf(s)}/>
            {labels && <text x={x(i)} y={y(n+(next-n)*half/step)-10} textAnchor="middle" fill="var(--ink)"
              fontWeight="550">{fmt(Math.round(n))}</text>}
            {endLabel && <text x={x(i)+11} y={y(n)+4} fill={color} fontWeight="600">{fmt(n)}</text>}
          </g>
        }))}
      </svg>
      {at!==undefined && <div className="rd-tip" style={at>last/2?{left:0}:{right:0}} aria-hidden="true">
        <b>{stamp(days[at])}</b>
        {series.map(s=><div key={s.name}><span>{s.name}</span><b>{valueText(s,at)}</b></div>)}
      </div>}
    </div>
  </>
}

function Columns({items,dim}:{items:Series[];dim:string}) {
  const total=items.reduce((n,r)=>n+r.total,0)
  const {ticks,cap}=scale(items.reduce((max,r)=>Math.max(max,r.total),0))
  return <div className="rd-columns" role="region" tabIndex={0} aria-label={'调用统计 · '+dimName(dim)}>
    <div className="rd-axis" style={{width:Math.max(27,fmt(cap).length*7+12)}} aria-hidden="true">
      {ticks.map(n=><span key={n} style={{bottom:100*n/cap+'%'}}>{fmt(n)}</span>)}
    </div>
    <div className="rd-cols">
      {ticks.map(n=><i key={n} style={{bottom:100*n/cap+'%'}}/>)}
      {items.map(({name,total:n,color})=><div key={name} title={name+' '+fmt(n)+' 次'}>
        <div className="rd-column" style={{height:100*n/cap+'%',background:color}}><b>{fmt(n)}</b></div>
        <div className="rd-caption"><span>{name}</span><small>{(100*n/total).toFixed(1)}%</small></div>
      </div>)}
    </div>
  </div>
}

function Recent({series,days}:{series:Series[];days:number[]}) {
  const [page,go]=useState(0)
  const pages=Math.ceil(series.length/4)
  const current=Math.min(page,pages-1)
  if(!series.some(r=>r.total))return <Empty>{series.length?'本时段未记录异常':'当前范围暂无数据'}</Empty>
  const start=current*4
  return <>
    {pages>1 && <nav className="rd-sets" aria-label="异常图例">
      <button type="button" aria-label="上一组" onClick={()=>go(current-1)} disabled={!current}><Icon name="ChevronLeft" size={14}/></button>
      {current+1} / {pages}
      <button type="button" aria-label="下一组" onClick={()=>go(current+1)} disabled={current===pages-1}><Icon name="ChevronRight" size={14}/></button>
    </nav>}
    <Lines title="最近异常" key={current} days={days} series={series.slice(start,start+4)}/>
  </>
}

export function Board({data,days,group,callDim,setCallDim,errorDim,setErrorDim}:{
  data:Data;days:number[];group:string
  callDim:string;setCallDim:(s:string)=>void;errorDim:string;setErrorDim:(s:string)=>void
}) {
  const rows=data.totals
  const {requests,calls,failed,errors,hits,series}=overview(rows,days)
  const columns=breakdown(rows,callDim,group)
  const recent=breakdown(rows,errorDim,group,days)
  return <div className="rd-board">
    <Stats items={[
      ['Send','请求总数',fmt(requests)],['FileWarning','请求异常',fmt(errors)],
      ['Wrench','工具调用',fmt(calls)],['CircleX','工具失败',fmt(failed)],
      ['ScanText','关键词命中',fmt(hits)],['MessagesSquare','涉及会话',fmt(data.sessions)],
    ]}/>
    <section className="rd-card rd-overview">
      {rows.length?<Lines hero days={days} series={series} title="命中与异常趋势"/>:
        <><h2>命中与异常趋势</h2><Empty>暂无请求或工具调用</Empty></>}
    </section>
    <div className="rd-bottom">
      <section className="rd-card">
        <div className="rd-line"><h2>调用统计</h2>
          <Pick name="调用统计维度" options={callDimensions} value={callDim} change={setCallDim} format={dimName}/>
        </div>
        {columns.length?<Columns key={callDim} items={columns} dim={callDim}/>:<Empty>当前范围暂无调用数据</Empty>}
      </section>
      <section className="rd-card">
        <div className="rd-line"><h2>最近异常</h2>
          <Pick name="异常统计维度" options={errorDimensions} value={errorDim} change={setErrorDim} format={dimName}/>
        </div>
        <Recent key={errorDim} days={days} series={recent}/>
      </section>
    </div>
  </div>
}
