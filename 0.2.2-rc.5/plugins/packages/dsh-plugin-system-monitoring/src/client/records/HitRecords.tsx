import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {Bootstrap,HitPage,HitQuery,Service} from '../transport/api'
import {duration,Empty,fmt,Icon} from '../components/Controls'
import {rowAction,stamp,type OpenDetail} from './Evidence'
import {Pager} from '../components/Pager'

type Props = {
  service:Service;state:Bootstrap;query:HitQuery;change:(patch:Partial<HitQuery>)=>void;close:()=>void
  hidden:boolean;open?:OpenDetail
}

export function HitRecords({service,state,query,change,close,hidden,open}:Props) {
  const scroll=useRef<HTMLDivElement>(null)
  const back=useRef<HTMLButtonElement>(null)
  const [result,setResult]=useState<{query:HitQuery;page:HitPage}>()
  const [failed,setFailed]=useState<HitQuery>()
  const page=result?.query===query?result.page:undefined
  const loading=!page && failed!==query
  useLayoutEffect(()=>{back.current?.focus()},[])
  useLayoutEffect(()=>{if(scroll.current)scroll.current.scrollTop=0},[query])
  useEffect(()=>{
    const ctrl=new AbortController()
    const {signal}=ctrl
    service.hits(state,query,signal).then(data=>{
      if(signal.aborted)return
      if(query.offset && query.offset>=data.count) {
        change({until:data.until,offset:Math.max(0,Math.ceil(data.count/query.pageSize)-1)*query.pageSize})
        return
      }
      setResult({query,page:data})
    }).catch(()=>{if(!signal.aborted)setFailed(query)})
    return ()=>ctrl.abort()
  },[service,state,query,change])

  return <>
    {!hidden && <div className="rd-line rd-hit-title">
      <button type="button" className="rd-btn" ref={back} onClick={close} aria-label="返回关键词分析"><Icon name="ArrowLeft"/></button>
      <h2>{query.group && <><span title={query.group}>{query.group}</span> · </>}命中记录</h2>
    </div>}
    <div className="rd-list rd-scroll rd-hits" hidden={hidden} role="region" tabIndex={0} aria-label="命中记录" ref={scroll} aria-busy={loading}>
      <table aria-label="关键词命中记录">
        <thead><tr><th>时间</th><th>请求来源</th><th>名称</th><th>关键词组</th><th>检测位置</th><th>结果</th><th>命中次数</th><th>耗时</th></tr></thead>
        <tbody>{page?.rows.map(r=>{
          const names=r.groups.join('、')
          const positions=r.positions.join('、') || '—'
          const status=r.category || '正常'
          return <tr key={r.id} {...(open && rowAction('查看命中详情 '+stamp(r)+' '+r.name,trigger=>open(r,trigger)))}>
            <td>{stamp(r)}</td>
            <td>{r.flow}</td><td title={r.name}>{r.name || '—'}</td>
            <td title={names}>{names}</td>
            <td title={positions}>{positions}</td>
            <td title={status} className={r.category?'rd-abnormal':undefined}>{status}</td>
            <td>{fmt(r.count)}</td>
            <td>{r.count>1 && r.ms!=null && <small>平均 </small>}{duration(r.ms)}</td>
          </tr>
        })}</tbody>
      </table>
      {loading && <div className="rd-skeleton" role="status" aria-label="正在读取命中记录"/>}
      {failed===query && <div role="alert">命中记录加载失败</div>}
      {page && !page.count && <Empty>暂无命中记录</Empty>}
    </div>
    {!hidden && failed!==query && <Pager query={query} count={page?.count??result?.page.count??0} filter={patch=>change({...patch,until:page?.until??query.until})} label="命中记录分页"/>}
  </>
}
