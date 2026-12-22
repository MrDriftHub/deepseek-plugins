const timestamp=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',
  day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
export const time=(value:number)=>Number.isFinite(value) && Math.abs(value)<=8640000000000000?timestamp.format(value):'—'
export function Highlight({text,term}:{text:string;term:string}) {
  const start=term?text.toLowerCase().indexOf(term.toLowerCase()):-1
  if(start<0) return <>{text}</>
  return <>{text.slice(0,start)}<mark>{text.slice(start,start+term.length)}</mark>{text.slice(start+term.length)}</>
}
