import {useMemo,useRef,useState,type KeyboardEvent,type PointerEvent} from 'react'
import {kinds,type TraceRow} from './ledger'

type Range=[number,number]
interface Props {
  rows:TraceRow[]
  actual:boolean
  selected:number|undefined
  select:(id:number)=>void
  range:Range|undefined
  focus:(range?:Range)=>void
}

const lane={user:0,context:0,system:0,message:1,compacted:1,tool:2,subtool:2}
const ordered=(a:number,b:number):Range=>a<=b?[a,b]:[b,a]
const duration=({start,end}:TraceRow)=>Number.isFinite(end-start)?Math.max(0,end-start):0
const describe=(row:TraceRow)=>{
  const ms=duration(row)
  return [row.turn===undefined?'':'第 '+row.turn+' 轮',kinds[row.kind],row.failed?'失败':'',
    ms>0?(ms<1000?Math.round(ms)+' ms':(ms/1000).toFixed(2)+' s'):'',row.preview.slice(0,120)].filter(Boolean).join(' · ')
}

// Keep instantaneous inputs selectable even alongside long-running calls.
function layout(rows:TraceRow[],actual:boolean) {
  const total=actual?rows.reduce((sum,row)=>sum+duration(row),0):0
  const min=total/rows.length*0.08
  const weights=rows.map(row=>total?Math.max(min,duration(row)):1)
  const scale=100/weights.reduce((a,b)=>a+b,0)
  let left=0
  return weights.map(weight=>{
    const start=left
    left+=weight*scale
    return {left:start,right:left}
  })
}

export function Timeline({rows,actual,selected,select,range,focus}:Props) {
  const spans=useMemo(()=>layout(rows,actual),[rows,actual])
  const drag=useRef<{pointer:number;anchor:number;x:number}|undefined>(undefined)
  const [draft,setDraft]=useState<Range>()
  const current=Math.max(0,rows.findIndex(row=>row.id===selected))
  const bounds=draft??range
  const start=bounds && spans[bounds[0]]
  const end=bounds && spans[bounds[1]]
  function index(event:PointerEvent<HTMLDivElement>) {
    const rect=event.currentTarget.getBoundingClientRect()
    const pct=(event.clientX-rect.left)/Math.max(1,rect.width)*100
    const found=spans.findIndex(item=>item.right>=pct)
    return found<0?spans.length-1:found
  }
  function cancel() {
    drag.current=undefined
    setDraft(undefined)
  }
  function key(event:KeyboardEvent<HTMLDivElement>) {
    if (event.key==='Escape' && (range || draft)) {
      event.preventDefault()
      event.stopPropagation()
      cancel()
      focus()
      return
    }
    let next=current
    switch(event.key) {
      case 'Home': next=0; break
      case 'End': next=rows.length-1; break
      case 'ArrowLeft': case 'ArrowDown': next=Math.max(0,current-1); break
      case 'ArrowRight': case 'ArrowUp': next=Math.min(rows.length-1,current+1); break
      case 'Enter': case ' ': break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    const anchor=range && range[0]===current?range[1]:range && range[1]===current?range[0]:current
    select(rows[next].id)
    focus(event.shiftKey?ordered(anchor,next):undefined)
  }
  return <section className="rd-trace-timeline" aria-label="轨迹时间线">
    <div className="rd-trace-lanes" aria-hidden="true"><span>输入</span><span>模型</span><span>工具</span></div>
    {!rows.length?<span className="rd-trace-empty-axis">无计时数据</span>:
      <div className="rd-trace-track" role="slider" tabIndex={0} aria-label="时间线，方向键定位，按住 Shift 选择范围，Esc 取消"
        aria-valuemin={1} aria-valuemax={rows.length} aria-valuenow={current+1} aria-valuetext={describe(rows[current])}
        onKeyDown={key}
        onPointerDown={event=>{
          if (!event.isPrimary || event.button!==0) return
          event.currentTarget.focus({preventScroll:true})
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current={pointer:event.pointerId,anchor:index(event),x:event.clientX}
        }}
        onPointerMove={event=>{
          const from=drag.current
          if (!from || from.pointer!==event.pointerId) return
          setDraft(Math.abs(event.clientX-from.x)>3?ordered(from.anchor,index(event)):undefined)
        }}
        onPointerUp={event=>{
          const from=drag.current
          if (!from || from.pointer!==event.pointerId) return
          const to=index(event)
          cancel()
          if (Math.abs(event.clientX-from.x)>3) focus(ordered(from.anchor,to))
          else {focus(); select(rows[to].id)}
        }}
        onPointerCancel={cancel} onLostPointerCapture={cancel}>
        {rows.map((row,i)=><span key={row.id} className="rd-trace-segment"
          data-kind={row.kind} data-active={row.id===selected || undefined} data-failed={row.failed || undefined}
          data-boundary={i>0 && row.turn!==undefined && row.turn!==rows[i-1].turn || undefined}
          data-outside={start && end && bounds && (i<bounds[0] || i>bounds[1]) || undefined}
          style={{left:spans[i].left+'%',width:(spans[i].right-spans[i].left)+'%'}}
          title={describe(row)}>
          <span style={{top:7+lane[row.kind]*14}}/>
        </span>)}
        {start && end && <span className="rd-trace-extent" style={{left:start.left+'%',width:(end.right-start.left)+'%'}}/>}
      </div>}
  </section>
}
