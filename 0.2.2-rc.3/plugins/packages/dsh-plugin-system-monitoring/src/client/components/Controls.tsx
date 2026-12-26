import { createElement, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import icons from '../icons.json'

export type IconName = keyof typeof icons
export function Icon({name,size=16}:{name:IconName;size?:number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {icons[name].map(([tag,attrs],i)=>createElement(String(tag),{...Object(attrs),key:i}))}
  </svg>
}

type ChoiceProps<T extends string|number> = {
  name:string; value:T; options:readonly T[]; change:(value:T)=>void; icon?:IconName; format?:(value:T)=>string
}

export function Pick<T extends string|number>({name,value,options,change,icon,format=String}:ChoiceProps<T>) {
  const id=useId()
  const button=useRef<HTMLButtonElement>(null)
  const list=useRef<HTMLSpanElement>(null)
  const [cursor,move]=useState(-1)
  const open=cursor>=0
  const selected=Math.max(0,options.indexOf(value))

  useLayoutEffect(()=>{
    if (!open) return
    const trigger=button.current!, popup=list.current!
    const scroller=trigger.closest('.rd-body')
    const place=()=>{
      const r=trigger.getBoundingClientRect(), bounds=scroller?.getBoundingClientRect()
      const left=Math.max(10,bounds?.left??0)
      const right=Math.min(window.innerWidth-10,bounds?.right??Infinity)
      popup.style.maxWidth=Math.max(0,right-left)+'px'
      popup.style.left=Math.max(left-r.left,Math.min(0,right-r.left-popup.offsetWidth))+'px'
      const below=Math.min(window.innerHeight,bounds?.bottom??Infinity)-r.bottom-6
      const above=r.top-Math.max(0,bounds?.top??0)-6
      const desired=Math.min(268,popup.scrollHeight+2)
      const up=below<desired && above>below
      popup.dataset.side=up?'above':'below'
      popup.style.maxHeight=Math.max(0,Math.min(desired,up?above:below))+'px'
    }
    const dismiss=(e:Event)=>{
      const target=e.target
      if (!(target instanceof Node) || (!trigger.contains(target) && !popup.contains(target))) move(-1)
    }
    place()
    const resize=new ResizeObserver(place)
    resize.observe(trigger)
    if (scroller) resize.observe(scroller)
    window.addEventListener('resize',place)
    window.addEventListener('scroll',dismiss,true)
    document.addEventListener('pointerdown',dismiss,true)
    return ()=>{
      resize.disconnect()
      window.removeEventListener('resize',place)
      window.removeEventListener('scroll',dismiss,true)
      document.removeEventListener('pointerdown',dismiss,true)
    }
  },[open])
  useLayoutEffect(()=>{
    const popup=list.current, item=popup?.children[cursor] as HTMLElement|undefined
    if (!popup || !item) return
    const bottom=item.offsetTop+item.offsetHeight
    if (item.offsetTop<popup.scrollTop) popup.scrollTop=item.offsetTop
    else if (bottom>popup.scrollTop+popup.clientHeight) popup.scrollTop=bottom-popup.clientHeight
  },[cursor])
  function choose(index:number) {
    move(-1)
    if (value!==options[index]) change(options[index])
  }
  function keyDown(e:KeyboardEvent<HTMLButtonElement>) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return
    if (e.key==='Escape' && open) move(-1)
    else if (e.key==='Enter' || e.key===' ') open ? choose(cursor) : move(selected)
    else if (e.key==='Home') move(0)
    else if (e.key==='End') move(options.length-1)
    else if (e.key==='ArrowDown' || e.key==='ArrowUp') {
      const step=e.key==='ArrowDown'?1:-1
      move(open ? (cursor+step+options.length)%options.length : selected)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  return <span className="rd-pick">
    <button type="button" ref={button} role="combobox" aria-haspopup="listbox" aria-label={name} title={format(value)}
      aria-expanded={open} aria-controls={open?id:undefined} aria-activedescendant={open?id+'-'+cursor:undefined}
      onKeyDown={keyDown} onBlur={()=>move(-1)} onClick={e=>{
        e.currentTarget.focus({preventScroll:true})
        move(open?-1:selected)
      }}>
      {icon && <Icon name={icon}/>}<span>{format(value)}</span><Icon name="ChevronDown" size={14}/>
    </button>
    {open && <span ref={list} className="rd-options" id={id} role="listbox" aria-label={name}
      onMouseDown={e=>e.preventDefault()}>
      {options.map((option,i)=><span key={option} id={id+'-'+i} role="option" aria-selected={option===value}
        data-active={i===cursor || undefined} onMouseMove={()=>move(i)} onClick={()=>choose(i)}>
        {format(option)}{option===value && <Icon name="Check" size={14}/>}
      </span>)}
    </span>}
  </span>
}
export function Modal({title,close,children}:{title:string;close:()=>void;children:ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el=ref.current!
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog ref={ref} aria-label={title} onCancel={close}>
    <div className="rd-line"><h2>{title}</h2><button type="button" aria-label="关闭" onClick={close}><Icon name="X"/></button></div>
    {children}
  </dialog>
}
export const fmt = (n:number)=>n.toLocaleString('en-US')
export const pct = (n:number,d:number)=>d ? (100*n/d).toFixed(2)+'%' : '—'
export const duration = (ms:number|null)=>ms===null?'—':ms<1000?Math.round(ms)+' ms':(ms/1000).toFixed(2)+' s'
export const date = (d:number)=>new Date(d*86400000).toISOString().slice(5,10).replace('-','/')
export const time = (t:number)=>new Date(t+28800000).toISOString().slice(5,16).replace('-','/').replace('T',' ')
export const colors = ['var(--purple)','var(--blue)','var(--amber)','var(--accent)','var(--green)','var(--slate)']
export function Empty({children}:{children:ReactNode}) {return <div className="rd-empty">{children}</div>}
