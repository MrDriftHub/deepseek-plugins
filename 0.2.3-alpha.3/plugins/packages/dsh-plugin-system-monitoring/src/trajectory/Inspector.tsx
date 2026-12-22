import {useRef,useState} from 'react'
import {Icon} from '../client/components/Controls'
import {isCall,kinds,type TraceRow} from './ledger'
import {Highlight,time} from './text'

export function Inspector({row,term,close}:{row:TraceRow;term:string;close:()=>void}) {
  const {entry,reply}=row
  const call=isCall(row)
  const output=reply?.text || (call && entry.result?entry.text:undefined)
  const input=call && !entry.result?entry.text:undefined
  const [tab,open]=useState(output?'输出':input?'输入':entry.text?'内容':'概览')
  const text=tab==='输出'?output:tab==='输入'?input:entry.text
  const usage=entry.usage
  const stats=[
    ['开始时间',time(row.start)],
    ['时长',row.end>row.start?(row.end-row.start).toLocaleString()+' 毫秒':null],
    ['模型',entry.model],['结果',reply?.result??entry.result],
    ['输入',usage?.input?.toLocaleString()],['输出',usage?.output?.toLocaleString()],
    ['缓存读取',usage?.cacheRead?.toLocaleString()],['缓存写入',usage?.cacheWrite?.toLocaleString()],
  ]
  return <>
    <div className="rd-inspect-title">
      <strong>{entry.tool||kinds[row.kind]}</strong>
      <span>{[row.turn!==undefined?'第 '+row.turn+' 轮':'',row.step!==undefined?'第 '+row.step+' 步':''].filter(Boolean).join(' · ')}</span>
      <button aria-label="关闭详情" onClick={close}><Icon name="X"/></button>
    </div>
    <div className="rd-inspect-tabs" role="group" aria-label="事件详情">
      {[...(input?['输入']:[]),...(output?['输出']:[]),...(!output&&!input&&entry.text?['内容']:[]),'概览'].map(name=>
        <button key={name} aria-pressed={name===tab} onClick={()=>open(name)}>{name}</button>)}
    </div>
    <div key={tab} className="rd-scroll rd-inspect-body" tabIndex={0}>
      {tab==='概览'||!text?<dl>{stats.map(([name,value])=>value && <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>:
        <pre data-code={call}><Highlight text={text} term={term}/></pre>}
    </div>
  </>
}

export function ResizeHandle() {
  const drag=useRef<{x:number;width:number}>()
  const [width,set]=useState<number>()
  const resize=(next:number)=>set(Math.max(300,Math.min(760,next)))
  return <div role="separator" tabIndex={0} aria-label="调整详情宽度" aria-orientation="vertical"
    aria-valuemin={300} aria-valuemax={760} aria-valuenow={width??400}
    className="rd-inspect-resize"
    onPointerDown={e=>{
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current={x:e.clientX,width:e.currentTarget.parentElement!.clientWidth}
    }}
    onPointerMove={e=>{
      if (drag.current) resize(drag.current.width+drag.current.x-e.clientX)
    }}
    onLostPointerCapture={()=>{drag.current=undefined}}
    onBlur={e=>{
      // The narrow layout hides the separator. Keep keyboard focus in the open inspector.
      if(!e.relatedTarget && !e.currentTarget.getClientRects().length) {
        e.currentTarget.parentElement?.focus({preventScroll:true})
      }
    }}
    onKeyDown={e=>{
      if(e.key!=='ArrowRight' && e.key!=='ArrowLeft') return
      e.preventDefault()
      resize(e.currentTarget.parentElement!.clientWidth+(e.key==='ArrowLeft'?24:-24))
    }}
    ref={el=>{if (el && width) el.parentElement!.style.width=width+'px'}}/>
}
