import { useLayoutEffect, useRef } from 'react'
import { monitorTabs, type Tab } from '../shared/api'
import type { Translate } from '../shared/locales'

const evaluationTabs: Tab[] = ['dashboard', 'questions', 'tasks', 'report']
const allTabs = [...evaluationTabs, ...monitorTabs]

export function Tabs({ t, value, showMonitoring, select }: {
  t: Translate; value: Tab; showMonitoring: boolean; select(tab: Tab): void
}) {
  const bar = useRef<HTMLDivElement>(null)
  const tabs = showMonitoring ? allTabs : evaluationTabs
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
