import {useEffect,useRef,useState} from 'react'
import {read,type Entry,type Thread} from './api'

const size=100
type Direction='initial'|'older'|'newer'
type History={entries:Entry[];count:number;offset:number}

// Keep a contiguous range of the server's redacted events. A list search
// opens around its hit. Ordinary opens start at the most recent batch.
export function useHistory(binding:string,thread:Thread) {
  const [window,setWindow]=useState<History>({entries:[],count:thread.count,offset:0})
  const [loading,setLoading]=useState<Direction>()
  const [failed,setFailed]=useState(false)
  const active=useRef<AbortController>()
  async function load(direction:Direction) {
    if (active.current) return
    const controller=new AbortController()
    active.current=controller
    setLoading(direction)
    setFailed(false)
    const {entries,count,offset}=window
    let start=direction==='older'?Math.max(0,offset-size):direction==='newer'?offset+entries.length:
      Math.max(0,Math.min(count-size,(thread.position??count)-size/2))
    const fetchAt=(offset:number)=>read(binding,thread.id,{offset,pageSize:size},controller.signal)
    try {
      let page=await fetchAt(start)
      if (direction==='initial' && thread.position===undefined && page.count!==count && (page.count>size||start>0)) {
        start=Math.max(0,page.count-size)
        page=await fetchAt(start)
      }
      if (controller.signal.aborted) return
      const batch=page.rows
      if (batch.some((e,i)=>e.seq!==start+i) || (!batch.length && page.count>0)) throw Error('Incomplete history')
      setWindow({count:page.count, offset:direction==='newer'?offset:start,
        entries:direction==='older'?[...batch.slice(0,offset-start),...entries]:
          direction==='newer'?[...entries,...batch]:batch})
    } catch {
      if (!controller.signal.aborted) {
        setWindow({count:0,offset:0,entries:[]})
        setFailed(true)
      }
    } finally {
      if (!controller.signal.aborted) { active.current=undefined; setLoading(undefined) }
    }
  }
  useEffect(()=>{
    void load('initial')
    return ()=>{ active.current?.abort();active.current=undefined }
  },[binding,thread])
  return {...window,loading,failed,load}
}
