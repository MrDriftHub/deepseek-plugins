import { useLayoutEffect, useRef } from 'react'
import { monitorTabs, type Access, type Tab } from '../shared/api'
import type { Translate } from '../shared/locales'

export function visibleTabs(access: Access) {
  const tabs: Tab[] = (['dashboard', 'questions', 'tasks', 'report'] as const).filter(tab => access[tab])
  tabs.push(...monitorTabs.filter(tab => access[tab]))
  return tabs
}

export function Tabs({ t, value, tabs, select }: {
  t: Translate; value: Tab; tabs: Tab[]; select(tab: Tab): void
}) {
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = bar.current!
    const active = el.querySelector<HTMLElement>('[aria-selected=true]')
    if (!active) return
    const reveal = () => {
      const left = active.offsetLeft
      if (left < el.scrollLeft) el.scrollLeft = left
      else if (left + active.offsetWidth > el.scrollLeft + el.clientWidth)
        el.scrollLeft = left + active.offsetWidth - el.clientWidth
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(el)
    return () => observer.disconnect()
  }, [value, tabs])
  return <div ref={bar} role="tablist" aria-label={t('title')}>
    {tabs.map((name, i) => <button key={name} type="button" role="tab" aria-selected={value === name}
      tabIndex={value === name ? 0 : -1} id={'re-' + name} aria-controls="re-panel" onKeyDown={e => {
        const k = e.key
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k)) return
        e.preventDefault()
        const next = k === 'Home' ? 0 : k === 'End' ? tabs.length - 1 : (i + (k === 'ArrowLeft' ? tabs.length - 1 : 1)) % tabs.length
        bar.current?.querySelectorAll('button')[next].focus({ preventScroll: true })
        select(tabs[next])
      }} onClick={() => select(name)}>{t(name)}</button>)}
  </div>
}
