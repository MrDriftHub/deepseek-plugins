import {fmt,Icon,Pick} from './Controls'
import type {Query} from '../transport/api'

type Pagination = Pick<Query,'offset'|'pageSize'>
export function Pager({count,query,filter,label='异常记录分页'}:{
  count:number;query:Pagination;filter:(patch:Partial<Pagination>)=>void;label?:string
}) {
  const {offset,pageSize}=query
  const pages=Math.max(1,Math.ceil(count/pageSize))
  const current=Math.floor(offset/pageSize)+1
  const start=Math.max(1,Math.min(current-2,pages-4))
  function go(page:number) {
    if (page!==current) filter({offset:(page-1)*pageSize})
  }
  return <footer className="rd-pager">
    <span>共 {fmt(count)} 条</span>
    <Pick name="每页条数" value={pageSize} options={[10,20,50,100]} format={size=>'每页 '+size+' 条'}
      change={pageSize=>filter({pageSize})}/>
    <nav aria-label={label}>
      <button aria-label="上一页" disabled={current<=1} onClick={()=>go(current-1)}><Icon name="ChevronLeft"/></button>
      {Array.from({length:Math.min(pages,5)},(_,i)=>start+i).map(page=>
        <button key={page} aria-current={current===page?'page':undefined} onClick={()=>go(page)}>{page}</button>)}
      <button aria-label="下一页" disabled={current>=pages} onClick={()=>go(current+1)}><Icon name="ChevronRight"/></button>
    </nav>
  </footer>
}
