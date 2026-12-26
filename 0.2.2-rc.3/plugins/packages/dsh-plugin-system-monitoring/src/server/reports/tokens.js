import { day } from '../../inspect.js'

// Day numbers already include the Beijing offset. UTC arithmetic on those numbers
// keeps month boundaries independent of the host and PostgreSQL time zones.
const start = (year, month) => Date.UTC(year,month-1,1)/86400000
export const validPeriod = ({year,month=1}) => start(year,month)<=day(Date.now())

export function tokenWindow(period,today) {
  if (typeof period==='number') return {from:today-period+1,to:today}
  const {year,month}=period
  const first=month??1
  const end=m=>Math.min(start(year,m+1),today+1)
  const from=start(year,first),to=end(month??12)-1
  const months=month ? undefined : Array.from({length:12},(_,i)=>{
    const day=start(year,i+1)
    return {day,days:Math.max(0,end(i+1)-day)}
  })
  return {from,to,months}
}

// Both the global totals and the per-model series come from one snapshot.
// token_days holds only the pre-model balance and anonymous coverage markers.
// Reading an entire year still returns at most twelve rows per model.
export async function readTokens(db,period) {
  const today=day(Date.now())
  const {from,to,months}=tokenWindow(period,today)
  const row=await db.readTokens({monthly:!!months,from,to})
  const totals=new Map((row.history??[]).map(entry=>[entry.day,entry]))
  const buckets=months??Array.from({length:to-from+1},(_,i)=>({day:from+i,days:1}))
  const history=buckets.map(({day,days})=>{
    const {observed=0,requests=0,reported=0,input=0,output=0}=totals.get(day)??{}
    // An idle monitored day and a gap both have zero requests, even in recent windows.
    return {day,requests,reported,input,output,days,observed}
  })
  return {today,firstDay:row.first??today,history,daily:row.daily??[]}
}
