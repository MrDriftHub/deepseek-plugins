import { useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import type { Tab } from '../shared/api'
import { Loading } from '../shared/Controls'
import type { Key, Translate } from '../shared/locales'

interface Props {
  t: Translate
  name: Tab | 'detail'
  fullscreenLabel?: string
  pending: boolean
  switching: boolean
  scrollKey?: string
  scopeKey?: string
  error?: Key
  children: ReactNode
}

// Keep the committed view briefly during navigation. Never hold an error
// or carry a snapshot outside the current authorization revision.
export function ViewPanel({ t, name, fullscreenLabel, pending, switching, scrollKey, scopeKey, error, children }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const last = useRef<{ scopeKey?: string; children: ReactNode }>()
  const [delayedView, setDelayedView] = useState<Props['name']>()
  const slow = pending && delayedView === name
  useLayoutEffect(() => {
    setDelayedView(undefined)
    if (!pending) return
    const timer = window.setTimeout(() => setDelayedView(name), 160)
    return () => clearTimeout(timer)
  }, [pending, name])
  const changingLibrary = scopeKey != null && last.current?.scopeKey != null && last.current.scopeKey !== scopeKey
  const holding = switching && !slow && !!last.current && !changingLibrary
  useLayoutEffect(() => {
    if (error || (switching && (slow || changingLibrary))) last.current = undefined
    else if (!switching) last.current = { scopeKey, children }
    panel.current?.toggleAttribute('inert', holding)
  }, [children, error, switching, slow, holding, scopeKey, changingLibrary])
  useLayoutEffect(() => {
    const table = panel.current?.querySelector('.re-scroll')
    if (table && scrollKey) table.scrollTop = 0
  }, [scrollKey])

  // Chromium 92 has no inert support. Keep filters and search available
  // while preventing actions against rows belonging to a previous query.
  function guard(event: SyntheticEvent) {
    if (holding || (pending && event.target instanceof Element && event.target.closest('.re-scroll, .re-detail'))) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  return <div ref={panel} id="re-panel" className="re-panel" role={fullscreenLabel ? 'region' : 'tabpanel'}
    aria-label={fullscreenLabel} aria-labelledby={fullscreenLabel ? undefined : 're-' + (name === 'detail' ? 'report' : name)}
    aria-busy={pending} data-updating={pending && slow && !switching || undefined}
    onClickCapture={guard} onKeyDownCapture={e => { if (e.key !== 'Tab') guard(e) }}>
    {error ? <div role="alert" className="re-empty">{t(error)}</div> :
      !switching ? children : holding ? last.current?.children : <Loading t={t} view={name} />}
  </div>
}
