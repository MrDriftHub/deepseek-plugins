import {facet,scopes} from '../inspect.js'
import type {Total} from './transport/api'

export const isTool = (r:Total)=>r.flow==='工具调用'
export const count = (rows:Total[])=>rows.reduce((n,r)=>n+r.count,0)
export function groups(rows:Total[],dim:string,group='',configured:string[]=[]) {
  const entries = new Map<string,Total[]>((dim==='关键词' ? group ? [group] : configured : []).map(k=>[k,[]]))
  for (const row of rows) for (const key of facet(row,dim)) {
    if (dim==='关键词' && group && key!==group) continue
    if (!entries.has(key)) entries.set(key,[])
    entries.get(key)!.push(row)
  }
  return Array.from(entries,([name,items])=>{
    const n = count(items), bad = count(items.filter(r=>r.category))
    const timed = items.reduce((n,r)=>n+r.timed,0)
    return {name,items,n,bad,rate:n?bad/n:0,ms:timed?items.reduce((n,r)=>n+r.elapsed,0)/timed:null}
  })
}

// Always aggregate the full filtered period, even when failure details are disabled or paginated.
export function bars(rows:Total[],dim:string,group:string,errors:boolean) {
  const values=groups(rows,dim,group).filter(r=>r.n>0)
  if (dim==='监测范围') values.sort((a,b)=>scopes.indexOf(a.name)-scopes.indexOf(b.name))
  else values.sort((a,b)=>errors ? b.bad-a.bad || b.n-a.n : b.n-a.n)
  return values.map(r=>({name:r.name,value:errors?r.bad:r.n}))
}

export function daily(rows:ReturnType<typeof groups>,days:number[],totals:Total[],keywords:boolean) {
  const sampled=new Set(totals.map(t=>t.day))
  let peak=1
  const grid=rows.map(row=>{
    const byDay=new Map<number,number>()
    for (const item of row.items) {
      const n=(byDay.get(item.day)??0)+(keywords || item.category ? item.count : 0)
      byDay.set(item.day,n)
      peak=Math.max(peak,n)
    }
    return days.map(d=>byDay.get(d)??(keywords && sampled.has(d)?0:null))
  })
  return {grid,peak}
}
