import {dimensions} from '../../inspect.js'
import {colors, date, duration, Empty, fmt, Icon, pct, type IconName} from '../components/Controls'
import {count,daily,groups} from '../statistics'
import type {Data} from '../transport/api'
import {rowAction} from '../records/Evidence'

const toolIcons:Record<string,IconName> = {
  db_query:'Database',write_file:'FilePenLine',shell:'Terminal',db_schema:'TableProperties',read_file:'FileText',
}
export type OpenHits = (group:string,trigger:HTMLElement,day?:number)=>void
function Comparison({rows,dim,open,users}:{rows:ReturnType<typeof groups>;dim:string;open:OpenHits;users:Data['users']}) {
  if (!rows.length) return <Empty>当前范围暂无数据</Empty>
  const max = Math.max(...rows.map(r=>r.rate),0.001)
  const tool = dim==='工具'
  const active = dim==='关键词' ? new Map(users.map(u=>[u.name,u.active])) : null
  return <div className="rd-scroll" tabIndex={0} role="region" aria-label={dim==='关键词'?'关键词':dim+'对比'}><table><thead><tr><th>{tool?'工具名称':dim}</th><th>{tool?'调用次数':dim==='关键词'?'命中次数':'总次数'}</th>
    {active && <th>涉及用户</th>}
    <th>{tool?'失败次数':'异常次数'}</th><th>{tool?'失败率':'异常率'}</th><th>平均耗时</th></tr></thead>
    <tbody>{rows.map((r,i)=><tr key={r.name}
      {...(active && rowAction('查看 '+r.name+' 命中记录',trigger=>open(r.name,trigger)))}>
      <td><span className="rd-clip" title={r.name}>{tool && <Icon name={Object.hasOwn(toolIcons,r.name)?toolIcons[r.name]:'Wrench'}/>}{r.name}</span></td>
      <td>{fmt(r.n)}</td>{active && <td>{fmt(active.get(r.name)??0)}</td>}
      <td><b>{fmt(r.bad)}</b></td><td><span className="rd-bar"><i style={{width:r.rate/max*100+'%',background:colors[i%colors.length]}}/></span>{pct(r.bad,r.n)}</td>
      <td>{duration(r.ms)}</td></tr>)}</tbody>
  </table></div>
}

export function Analysis({data,dim:selected,days,select,rules,group,open,hidden,keywordOnly}:{data:Data;dim:string;days:number[];select:(s:string)=>void
  rules:string[];group:string;open:OpenHits;hidden:boolean;keywordOnly?:boolean}) {
  const dim=keywordOnly?'关键词':selected
  const keywords=dim==='关键词'
  const rows=groups(data.totals,dim,group,rules).sort((a,b)=>keywords?b.n-a.n:b.bad-a.bad || b.n-a.n)
  const {grid,peak}=daily(rows,days,data.totals,keywords)
  return <div className={keywordOnly?'rd-analysis rd-keyword-only':'rd-analysis'} hidden={hidden}>
    {!keywordOnly && <div className="rd-dims">{dimensions.map(x=><button key={x} aria-pressed={x===dim} onClick={()=>select(x)}>{x}</button>)}</div>}
    {!rows.length?<Empty>当前范围暂无数据</Empty>:<>
      <section className="rd-card"><div className="rd-line"><h2>{keywords?'每日命中':dim==='工具'?'每日工具失败次数':'每日异常次数'}</h2><small>— 无样本</small></div>
        <div key={dim} className="rd-scroll" tabIndex={0} role="region" aria-label={'每日'+dim+'统计'}><table className="rd-heat"><thead><tr><th>{dim}</th>{days.map(d=><th key={d}>{date(d)}</th>)}</tr></thead>
          <tbody>{grid.map((cells,i)=><tr key={rows[i].name}
            {...(keywords && rowAction('查看 '+rows[i].name+' 全时段命中记录',trigger=>open(rows[i].name,trigger)))}>
            <td title={rows[i].name}>{rows[i].name}</td>{cells.map((v,j)=>
            <td key={j}>{keywords && v ? <button type="button" className="rd-day"
              aria-label={rows[i].name+' '+date(days[j])+' 命中 '+fmt(v)+' 次'}
              onClick={e=>{e.stopPropagation();open(rows[i].name,e.currentTarget,days[j])}}
              style={{background:'rgba(48, 93, 206, '+(.15+.85*v/peak)+')',color:v/peak>.55?'white':undefined}}>{fmt(v)}</button>
              : <span style={{background:v?'rgba(48, 93, 206, '+(.15+.85*v/peak)+')':undefined,
              color:v && v/peak>.55?'white':undefined}}>{v??'—'}</span>}</td>)}</tr>)}</tbody>
        </table></div>
      </section>
      <section className="rd-card"><div className="rd-line"><h2>{keywords?dim:dim+'对比'}</h2>{keywords && <small>共 {fmt(count(data.totals.filter(r=>r.groups.length)))} 次命中</small>}</div>
        <Comparison key={dim} rows={rows} dim={dim} users={data.users} open={open}/></section>
    </>}
  </div>
}
