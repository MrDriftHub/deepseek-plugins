import {scopes, sizeLabel} from '../../inspect.js'
import type {Total} from '../transport/api'
import {daily, groups, isTool} from '../statistics.ts'

export const callDimensions=['监测范围','关键词','工具','模型','请求体内容','内容来源','请求链路','请求体大小','检测位置','HTTP 状态']
export const errorDimensions=[...callDimensions,'错误码','异常网页']
export const dimName=(name:string)=>name==='监测范围'?'请求来源':name==='关键词'?'关键词分组':name

export type Series={name:string; total:number; values:(number|null)[]; color:string}
const colors=['var(--blue)','var(--amber)','var(--purple)','var(--slate)','var(--green)']
const sizes=[0,1024,16384,65536,null].map(sizeLabel)

// A single request can match several groups. Count it once in the overview.
export function overview(rows:Total[],days:number[]) {
  const byDay=new Map<number,{hits:number;errors:number}>()
  let requests=0,calls=0,failed=0,errors=0,hits=0
  for (const row of rows) {
    const n=row.count
    const value=byDay.get(row.day)??{hits:0,errors:0}
    if (isTool(row)) {
      calls+=n
      if (row.category) failed+=n
    } else {
      requests+=n
      if (row.category) errors+=n
    }
    if (row.category) value.errors+=n
    if (row.groups.length) {value.hits+=n;hits+=n}
    byDay.set(row.day,value)
  }
  const series:Series[]=[
    {name:'关键词命中',total:hits,color:'var(--green)',values:days.map(day=>byDay.get(day)?.hits??null)},
    {name:'异常',total:errors+failed,color:'var(--rd-error)',values:days.map(day=>byDay.get(day)?.errors??null)},
  ]
  return {requests,calls,failed,errors,hits,series}
}

export function breakdown(rows:Total[],dim:string,group:string,days?:number[]):Series[] {
  const items=groups(rows,dim,group).filter(r=>r.n>0)
  const order=dim==='监测范围'?scopes:dim==='请求体大小'?sizes:undefined
  items.sort(order?(a,b)=>order.indexOf(a.name)-order.indexOf(b.name):(a,b)=>b.n-a.n || a.name.localeCompare(b.name))
  const values=days ? daily(items,days,rows,false).grid : []
  const series=items.map(({name,n,bad},i)=>({
    name,total:days?bad:n,values:values[i]??[],color:colors[(order?order.indexOf(name):i)%colors.length]??colors[0],
  }))
  // Keep the source and size axes stable. Prioritise failures when many tool names compete for space.
  return days && !order ? series.sort((a,b)=>b.total-a.total) : series
}

export function scale(max:number) {
  const ticks=Math.min(4,Math.max(1,max))
  const step=[1,2,3,4,5,8,10,15,20,25,30,40,50,75,100,150,200,250,500].find(n=>n*ticks>=max)??Math.ceil(max/ticks)
  return {ticks:Array.from({length:ticks+1},(_,i)=>i*step),cap:ticks*step}
}

export function runs(values:(number|null)[]) {
  const chunks:number[][]=[]
  values.forEach((n,i)=>{
    if (n===null) return
    if (!i || values[i-1]===null) chunks.push([])
    chunks[chunks.length-1].push(i)
  })
  return chunks
}
