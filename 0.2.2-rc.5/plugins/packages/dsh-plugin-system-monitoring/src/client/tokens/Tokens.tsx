import {useMemo, useState} from 'react'
import type {TokenDay, TokenPeriod, TokenReport} from '../transport/api'
import {Empty, fmt} from '../components/Controls'
import {Stats, type Metric} from '../dashboard/Stats'
import {Lines} from '../dashboard/Dashboard'
import type {Series} from '../dashboard/trendData'

type Usage = Pick<TokenDay,'requests'|'reported'|'input'|'output'|'cacheReported'|'read'|'miss'>
type ModelUsage = [string|null, Usage]
const empty = ():Usage=>({requests:0,reported:0,input:0,output:0,cacheReported:0,read:0,miss:0})
const volume = (row:Usage)=>row.input+row.output
function add(sum:Usage,row:Usage) {
  sum.requests+=row.requests
  sum.reported+=row.reported
  sum.input+=row.input
  sum.output+=row.output
  sum.cacheReported+=row.cacheReported
  sum.read+=row.read
  sum.miss+=row.miss
}

function summarize({daily,history}:TokenReport,model:string) {
  const byDay=new Map(history.map(h=>[h.day,empty()]))
  const byModel=new Map<string,Usage>()
  for (const row of daily) {
    if (model && model!==row.model) continue
    const day=byDay.get(row.day)
    if (!day) continue
    add(day,row)
    const item=byModel.get(row.model)??empty()
    add(item,row)
    byModel.set(row.model,item)
  }
  const sum=empty(),legacy=empty()
  for (const h of history) {
    const day=byDay.get(h.day)!
    if (!model) {
      // The activity totals include both old requests and new per-model observations.
      // Preserve the older balance without attributing it to any model or cache bucket.
      for (const key of ['requests','reported','input','output'] as const) {
        legacy[key]+=h[key]-day[key]
        day[key]=h[key]
      }
    }
    add(sum,day)
  }
  const models:ModelUsage[]=[...byModel].sort(([,a],[,b])=>volume(b)-volume(a))
  if (legacy.requests>0) models.push([null,legacy])
  const buckets=history.map(h=>({
    ...byDay.get(h.day)!,day:h.day,days:h.days??1,observed:h.observed??1,
  }))
  return {sum,models,buckets}
}

const compact=new Intl.NumberFormat('en-US',{minimumFractionDigits:1,maximumFractionDigits:1})
function amount(n:number) {
  if (n>=1e8) return compact.format(n/1e8)+' 亿'
  if (n>=1e4) return compact.format(n/1e4)+' 万'
  return fmt(n)
}
const rate=({read,miss}:Usage)=>read+miss?(100*read/(read+miss)).toFixed(1)+'%':'—'

type Bucket=ReturnType<typeof summarize>['buckets'][number]
type Coverage=Pick<Bucket,'days'|'observed'>
function dailyAverage(row:Usage,{observed}:Coverage) {
  return row.reported && observed>0 ? Math.round(volume(row)/observed) : null
}

function annualMonth(year:number,today:number,rows:Bucket[]) {
  const date=new Date(today*86400000)
  if (year===date.getUTCFullYear()) return date.getUTCMonth()+1
  for (let i=rows.length-1;i>=0;i--) {
    if (rows[i].reported) return i+1
  }
  return 12
}

const formatAverage=(n:number|null)=>n===null?'—':fmt(n)

function TokenStats({sum,average,coverage,month,recent}:{
  sum:Usage;average:number|null;coverage:Coverage;month?:number;recent:boolean
}) {
  const total=volume(sum)
  const {observed}=coverage
  const hint=!observed?'本时段未采集用量':average===null?'模型未上报词元用量':
    (month?month+' 月':'')+'词元总量 ÷ 已采集 '+observed+' 天'
  function metric(icon:Metric[0],label:string,n:number|null,description?:string):Metric {
    if (!sum.reported || n===null) return [icon,label,'—',undefined,description]
    return [icon,label,description && n<100000?fmt(n):amount(n),fmt(n),description]
  }
  return <Stats items={[
    metric('Layers','词元总量',total),
    metric('Download','输入词元',sum.input),
    metric('Upload','输出词元',sum.output),
    metric('Activity','单次平均',sum.reported?Math.round(total/sum.reported):null),
    metric('CalendarDays',month?month+' 月日均':recent?'时段日均':'日平均消耗',average,hint),
    ['Percent','缓存命中率',rate(sum)],
  ]}/>
}

function ModelTable({models,coverage}:{models:ModelUsage[];coverage?:Coverage}) {
  const cell=(count:number,n:number)=><td title={count?fmt(n):undefined}>{count?amount(n):'—'}</td>
  return <div className="rd-scroll" tabIndex={0} role="region" aria-label="模型用量">
    <table><thead><tr>{['模型','请求次数','缓存命中','缓存未命中','输出','词元总量',...(coverage?['日均消耗']:[]),'命中率'].map(name=>
      <th scope="col" key={name}>{name}</th>)}</tr></thead>
      <tbody>{models.map(([model,r])=><tr key={model===null?'history':'model-'+model}>
        <td title={model??undefined}>{model??'历史汇总（未分模型）'}</td>
        <td>{fmt(r.requests)}</td>
        {cell(r.cacheReported,r.read)}{cell(r.cacheReported,r.miss)}
        {cell(r.reported,r.output)}{cell(r.reported,volume(r))}
        {coverage && <td>{formatAverage(dailyAverage(r,coverage))}</td>}
        <td><div className="rd-token-rate">
          {r.read+r.miss>0 && <span aria-hidden="true"><i style={{flex:r.read}}/><i style={{flex:r.miss}}/></span>}
          <b>{rate(r)}</b>
        </div></td>
      </tr>)}</tbody>
    </table>
  </div>
}

function MonthTable({rows,select}:{rows:Bucket[];select:(month:number)=>void}) {
  return <div className="rd-scroll rd-token-months" tabIndex={0} role="region" aria-label="月度明细">
    <table><thead><tr>{['月份','日均消耗','词元总量','输入','输出','命中率'].map(name=>
      <th scope="col" key={name}>{name}</th>)}</tr></thead>
      <tbody>{rows.map((r,i)=>{
        const month=i+1
        const average=dailyAverage(r,r)
        const end=new Date((r.day+r.days)*86400000)
        const note=!r.days?'未到':!r.observed?'未采集':r.observed<r.days?'已采集 '+r.observed+' / '+r.days+' 天':
          end.getUTCDate()!==1?'截至 '+r.days+' 日':r.days+' 天'
        return <tr key={r.day} tabIndex={r.days?0:undefined}
          onClick={r.days?()=>select(month):undefined}
          onKeyDown={e=>{
            if (r.days && (e.key==='Enter' || e.key===' ')) {e.preventDefault();select(month)}
          }}>
          <td>{month} 月 <small>{note}</small></td>
          <td><b>{formatAverage(average)}</b></td>
          {[volume(r),r.input,r.output].map((n,k)=><td key={k}>{r.reported?fmt(n):'—'}</td>)}
          <td>{rate(r)}</td>
        </tr>
      }).reverse()}</tbody>
    </table>
  </div>
}

type TokenProps={
  data?:TokenReport;model:string;period?:TokenPeriod;selectMonth?:(m:number)=>void
}
type Trend='volume'|'cache'|'io'
export function Tokens({data,model,period,selectMonth}:TokenProps) {
  const calendar=typeof period==='object'?period:undefined
  const annual=!!calendar && !calendar.month
  const [trend,change]=useState<Trend>('volume')
  const mode=!calendar && trend==='volume'?'cache':trend
  const summary=useMemo(()=>data && summarize(data,model),[data,model])
  if (!data || !summary) return <div className="rd-token-skeleton" role="status" aria-label="正在读取词元用量"><div/><div/><div/></div>
  const {sum,models,buckets}=summary
  const coverage=buckets.reduce((a,r)=>({days:a.days+r.days,observed:a.observed+r.observed}),{days:0,observed:0})
  const month=annual?annualMonth(calendar.year,data.today,buckets):undefined
  const focus=month?buckets[month-1]:undefined
  const average=dailyAverage(focus??sum,focus??coverage)
  const cache=mode==='cache'
  const quantity=mode==='volume'
  const line=(key:'input'|'output'|'read'|'miss',name:string,color:string):Series=>({
    name,color:'var(--'+color+')',total:sum[key],
    values:buckets.map(r=>r[cache?'cacheReported':'reported']?r[key]:null),
  })
  const series:Series[]=quantity?[{
    name:annual?'日均消耗':'每日消耗',color:'var(--blue)',total:sum.input+sum.output,
    values:buckets.map(r=>annual?dailyAverage(r,r):r.reported?volume(r):r.observed && !r.requests?0:null),
  }]:cache?[line('read','缓存命中','green'),line('miss','缓存未命中','amber')]:
    [line('input','输入','purple'),line('output','输出','blue')]
  const title=quantity?(annual?'各月日均消耗':'每日词元消耗'):
    cache?(annual?'各月缓存用量':'输入词元趋势'):(annual?'各月输入与输出':'词元用量趋势')
  const axis=buckets.map((r,i)=>annual?i+1:r.day)
  const openMonth=annual && selectMonth?(m:number)=>{
    if (buckets[m-1]?.days) selectMonth(m)
  }:undefined
  const stamp=annual?(m:number)=>m+'月':calendar?(d:number)=>new Date(d*86400000).getUTCDate()+'日':undefined
  const trends:Trend[]=calendar?['volume','cache','io']:['cache','io']
  const labels={volume:annual?'日均消耗':'每日消耗',cache:'缓存对比',io:'输入与输出'}
  const hasValues=series.some(s=>s.values.some(v=>v!==null))
  const incomplete=coverage.observed<coverage.days
  const note=calendar && incomplete?'已采集 '+coverage.observed+' / '+coverage.days+' 天':
    cache && sum.cacheReported>0 && sum.cacheReported<sum.requests?'缓存明细 '+fmt(sum.cacheReported)+' / '+fmt(sum.requests)+' 次':''
  return <div className="rd-board rd-tokens">
    <TokenStats sum={sum} recent={!calendar} average={average} coverage={focus??coverage} month={month}/>
    <section className="rd-card rd-token-trend">
      <div className="rd-heading"><h2>{title}</h2>{note && <small>{note}</small>}</div>
      <div className="rd-token-switch" role="group" aria-label="词元统计维度">
        {trends.map(key=><button key={key} type="button" aria-pressed={mode===key}
          onClick={()=>change(key)}>{labels[key]}</button>)}
      </div>
      {hasValues?<Lines key={title} title={title} days={axis} series={series} format={amount} unit="" stamp={stamp}
        totals={!quantity} onSelect={openMonth} showValues={annual && quantity}
        reference={!annual && quantity?average??undefined:undefined}/>:
        <Empty>{!coverage.observed?'本时段未采集用量':!sum.requests?'暂无模型请求':cache?'暂无缓存明细':
          '模型未上报词元用量'}</Empty>}
    </section>
    <section className="rd-card">
      <div className="rd-line"><h2>{annual?'月度明细':'模型用量'}</h2>
        <small>{fmt(sum.requests)} 次模型请求{sum.reported<sum.requests && ' · '+fmt(sum.reported)+' 次已上报词元'}</small>
      </div>
      {annual && selectMonth?<MonthTable key={model} rows={buckets} select={selectMonth}/>:
        models.length?<ModelTable key={model} models={models} coverage={calendar?coverage:undefined}/>:<Empty>暂无模型请求</Empty>}
    </section>
  </div>
}
