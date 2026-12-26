import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import {Empty,Icon} from '../client/components/Controls'
import type {Thread} from './api'
import {useHistory} from './history'
import {Inspector,ResizeHandle} from './Inspector'
import {buildLedger,contains,isCall,kinds,matches,summary,type TraceRow} from './ledger'
import {Highlight,time} from './text'
import {Timeline} from './Timeline'

const controls={turns:'轮次',calls:'调用',nested:'子调用'}
type Level=keyof typeof controls
const levels=Object.keys(controls) as Level[]
const expanded={turns:false,calls:false,nested:false}

function RowText({row,term}:{row:TraceRow;term:string}) {
  const result=row.reply && (summary(row.reply.text)||row.reply.result)
  const showInput=term && !row.preview.toLowerCase().includes(term.toLowerCase()) &&
    row.entry.text?.toLowerCase().includes(term.toLowerCase())
  const preview=showInput?[row.entry.tool,summary(row.entry.text)].filter(Boolean).join('  '):row.preview
  return <>
    <span className="rd-log-preview"><Highlight text={preview} term={term}/></span>
    {result && <><span aria-hidden="true">→</span><span className="rd-log-output"><Highlight text={result} term={term}/></span></>}
  </>
}

export function Ledger({binding,thread,term}:{binding:string;thread:Thread;term:string}) {
  const {entries,count,offset,load,loading,failed}=useHistory(binding,thread)
  const [actual,toggle]=useState(false)
  const [collapsed,fold]=useState(expanded)
  const [range,focus]=useState<[number,number]>()
  const [selected,select]=useState<number>()
  const [search,edit]=useState('')
  const scroller=useRef<HTMLDivElement>(null)
  const first=useRef(true)
  const anchor=useRef<{id:string;top:number}>()
  const rows=useMemo(()=>buildLedger(entries),[entries])
  const needle=search.trim().toLowerCase()
  const visible=useMemo(()=>rows.filter((row,i)=>{
    if(needle) return matches(row,needle)
    if (collapsed.turns) return !i || row.turn!==rows[i-1].turn
    return !(collapsed.calls && isCall(row)) && !(collapsed.nested && row.kind==='subtool')
  }),[rows,needle,collapsed])
  const selectedRow=visible.find(row=>contains(row,selected))
  const match=rows.find(row=>contains(row,thread.position))
  const target=selectedRow ?? (needle ? undefined : match)

  function locate(id:number) {
    select(id)
    focus(undefined)
    scroller.current?.querySelector('[data-id="'+id+'"]')?.scrollIntoView({block:'nearest'})
  }
  function close() {
    select(undefined)
    scroller.current?.querySelector<HTMLButtonElement>('[data-active=true]')?.focus({preventScroll:true})
  }
  function more(direction:'newer'|'older') {
    if(direction==='older') {
      const row=scroller.current?.querySelector<HTMLElement>('[data-id]')
      if(row) anchor.current={id:row.dataset.id!,top:row.getBoundingClientRect().top}
    }
    focus(undefined)
    void load(direction)
  }
  useLayoutEffect(()=>{
    const el=scroller.current
    if(!el || !entries.length) return
    if(first.current) {
      first.current=false
      if(match) el.querySelector('[data-hit=true]')?.scrollIntoView({block:'center'})
      else el.scrollTop=el.scrollHeight
    } else if(anchor.current) {
      const row=el.querySelector('[data-id="'+anchor.current.id+'"]')
      if(row) el.scrollTop+=row.getBoundingClientRect().top-anchor.current.top
      anchor.current=undefined
    }
  },[entries,match])
  useLayoutEffect(()=>{
    if(selectedRow) scroller.current?.querySelector('[data-active=true]')?.scrollIntoView({block:'nearest'})
  },[selectedRow])

  if(failed) return <Empty>轨迹读取失败，请刷新重试</Empty>
  if(!entries.length && (loading || count)) return <div className="rd-skeleton" role="status" aria-label="正在读取轨迹"/>
  return <div className="rd-ledger" onKeyDown={e=>{
    if(e.key!=='Escape') return
    if(selectedRow) close()
    else if(range) focus(undefined)
    else return
    e.stopPropagation()
    e.preventDefault()
  }}>
    <div role="toolbar" aria-label="轨迹工具栏" className="rd-log-toolbar">
      <button aria-pressed={actual} title={actual?'使用等宽操作':'使用实际时长'} onClick={()=>toggle(!actual)}>
        <Icon name="Timer" size={14}/>时长
      </button>
      {levels.map(key=>{
        const label=(collapsed[key]?'展开':'收起')+'所有'+controls[key]
        return <button key={key} aria-pressed={collapsed[key]} aria-label={label} title={label} onClick={()=>{
          fold({...collapsed,[key]:!collapsed[key]})
          edit(''); select(undefined); focus(undefined)
        }}><span aria-hidden="true">{collapsed[key]?'⊞':'⊟'}</span>{controls[key]}</button>
      })}
      <label><Icon name="Search" size={13}/>
        <input type="search" placeholder="搜索轨迹" aria-label="搜索轨迹" title="在已加载的轨迹中搜索" value={search}
          onChange={e=>{edit(e.target.value);focus(undefined);select(undefined);fold(expanded)}}/>
      </label>
    </div>
    {!!visible.length && <Timeline rows={visible} actual={actual} selected={target?.id}
      select={locate} range={range} focus={focus}/>}
    <div className="rd-log-split">
      <div ref={scroller} className="rd-scroll rd-log-rows" aria-busy={!!loading}>
        {offset>0 && <button className="rd-log-more" disabled={!!loading} onClick={()=>more('older')}>
          {loading==='older'?'正在加载…':'加载更早的记录'}</button>}
        {visible.length?<ol aria-label="执行轨迹">{visible.map((row,index)=>{
          const boundary=!index || row.turn!==visible[index-1].turn
          return <li key={row.id} data-turn={boundary} data-faded={range && (index<range[0] || index>range[1])}>
            <button data-id={row.id} data-hit={!selectedRow && !needle && row===match} data-active={row===selectedRow} data-kind={row.kind}
              data-failed={row.failed} aria-pressed={row===selectedRow} title={time(row.entry.time)+' · '+row.preview.slice(0,240)}
              onClick={()=>row===selectedRow?close():locate(row.id)}>
              <span className="rd-log-kind">
                {boundary && row.turn!==undefined && <small>第 {row.turn} 轮</small>}
                <b>{kinds[row.kind]}</b>
              </span>
              <RowText row={row} term={needle||term}/>
            </button>
          </li>
        })}</ol>:<Empty>{needle?'已加载的轨迹中没有匹配记录':'暂无轨迹'}</Empty>}
        {offset+entries.length<count && <button className="rd-log-more" disabled={!!loading} onClick={()=>more('newer')}>
          {loading==='newer'?'正在加载…':'加载后续记录'}</button>}
      </div>
      {selectedRow && <aside className="rd-inspector" aria-label="记录详情" tabIndex={-1}>
        <ResizeHandle/>
        <Inspector key={selectedRow.id} row={selectedRow} term={needle||term} close={close}/>
      </aside>}
    </div>
  </div>
}
