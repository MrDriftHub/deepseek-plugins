import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useDebounced, useQuery, type Boot, type Data, type Detail, type Filter, type List,
  type Question, type Report, type Run, type Tab } from './api'
import { Toast, type ToastTone } from '../../../../shared/client/Toast.js'
import { useGeneration } from './useGeneration'
import { Board, type Layout } from './Board'
import { Hints, Icon, Loading, Pager, Search, Select } from './Controls'
import { Dialog, type DialogState } from './Dialogs'
import { Questions, ReportRows, Single, Summary, Tasks } from './Results'
import type { Key, Translate } from './locales'

const tones: Partial<Record<Key, ToastTone>> = {
  added: 'success', saved: 'success', deleted: 'success', started: 'success', stopped: 'success',
  batchReady: 'success', generating: 'info', partialSearch: 'warning', batchStatusError: 'warning',
}

export function Launcher() {
  return <Icon name="logo" size={16} />
}

export function Page({ t, revision }: { t: Translate; revision: number }) {
  // The host can resize this panel without resizing the window. Older
  // Chromium clients do not support CSS container queries.
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const panel = ref.current!
    const resize = () => {
      const width = panel.offsetWidth
      panel.toggleAttribute('data-short-panel', panel.offsetHeight < 745)
      panel.toggleAttribute('data-medium', width <= 1040)
      panel.toggleAttribute('data-compact', width <= 770)
      panel.toggleAttribute('data-narrow', width <= 510)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(panel, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])
  return <main ref={ref} className="rag-eval"><DatasetPage t={t} key={revision} panel={ref} /><Hints panel={ref} /></main>
}
type PanelProps = { t: Translate; panel: React.RefObject<HTMLElement> }
function DatasetPage({ t, panel }: PanelProps) {
  const { data, error } = useQuery<Boot>({ action: 'libraries' })
  if (!data) return <>
    <header><h1>{t('title')}</h1></header>
    {error ? <div className="re-empty" role="status">{t(error)}</div> : <Loading t={t} />}
  </>
  return <Workspace t={t} panel={panel} {...data} />
}

function Workspace({ t, config, libraries, panel }: Boot & PanelProps) {
  const [tab, setTab] = useState<Tab>('dashboard')
  const [layout, setLayout] = useState<Layout>('wide')
  const [libraryId, setLibrary] = useState('')
  const [limit, setLimit] = useState(0)
  const [days, setDays] = useState(14)
  const [full, setFull] = useState(false)
  const fullscreen = async () => {
    const el = panel.current
    if (!el) return
    if (full) {
      if (document.fullscreenElement === el) await document.exitFullscreen().catch(() => {})
      setFull(false)
    } else {
      setFull(true)
      // A windowed presentation is also usable in embedded viewers without the full-screen API.
      if (document.fullscreenEnabled && el.requestFullscreen) await el.requestFullscreen().catch(() => {})
    }
  }
  useLayoutEffect(() => {
    const el = panel.current!
    if (!full) return
    el.classList.add('re-full')
    const exit = () => { if (document.fullscreenElement !== el) setFull(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setFull(false) }
    document.addEventListener('fullscreenchange', exit)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('fullscreenchange', exit)
      document.removeEventListener('keydown', key)
      if (document.fullscreenElement === el) void document.exitFullscreen().catch(() => {})
      el.classList.remove('re-full')
    }
  }, [full, panel])
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const [text, setText] = useState('')
  const keyword = useDebounced(text, 180)
  const [filter, setFilter] = useState<Filter>('all')
  const [runId, chooseRun] = useState<string>()
  const [index, setIndex] = useState<number>()
  const [dialog, show] = useState<DialogState>()
  const [version, update] = useState(0)
  const [toasts, say] = useState<{ id: number; key: Key; count?: number }[]>([])
  const sequence = useRef(0)
  const notify = useCallback((key: Key, count?: number) => {
    const next = { key, count, id: ++sequence.current }
    say(queue => {
      const notices = queue.filter(item => item.key !== 'generating' && item.key !== key)
      return [...notices, next]
    })
  }, [])
  const toast = toasts[0]
  const batch = useGeneration(notify)
  const stage = batch.busy ? 'running' : batch.job?.status
  const batchLabel = stage === 'running' ? t('generating') : batch.job?.status === 'ready' ? t('batchPending', { count: batch.job.made })
    : batch.job?.status === 'failed' ? t(batch.job.error) : t('batch')
  const detail = tab === 'report' && index != null
  const payload = tab === 'dashboard' ? { action: tab, libraryId: libraryId || undefined, days, limit: limit || undefined }
    : detail ? { action: 'detail', keyword, filter, runId, index } : {
    action: tab, keyword, page, pageSize: size, ...(tab === 'report' ? { runId, filter } : {}),
  }
  const { data, error } = useQuery<Data>(payload, version, !detail)
  const last = useRef<Data>()
  useEffect(() => {
    if (data) last.current = data
    if (error) last.current = undefined
  }, [data, error])
  const state = error ? undefined : data || last.current
  const list = data && 'items' in data ? data : undefined
  const summary = state && 'history' in state && tab === 'report' && !detail ? state : undefined
  const active = state?.active
  const openTab = (next: Tab, id?: string) => {
    setTab(next)
    setIndex(undefined)
    setPage(1)
    setText('')
    setFilter('all')
    if (next === 'report' || id !== undefined) chooseRun(id)
    update(n => n + 1)
  }
  const changePage = (next: number) => { setPage(next); update(n => n + 1) }
  const back = () => { setIndex(undefined); setPage(Math.floor((index ?? 0) / size) + 1) }
  const success = (action: DialogState['kind'], id?: string) => {
    show(undefined)
    if (action === 'run') { openTab('report', id); notify('started') }
    else if (action === 'generate') { batch.reset(); openTab('questions'); notify('added') }
    else if (action === 'save') {
      if (dialog?.kind === 'save' && !dialog.row) { setText(''); setPage(1) }
      notify(dialog?.kind === 'save' && !dialog.row ? 'added' : 'saved')
    } else {
      if (action === 'removeRun' && dialog?.kind === 'removeRun' && dialog.task.id === runId) chooseRun(undefined)
      notify(action === 'cancel' ? 'stopped' : 'deleted')
    }
    update(n => n + 1)
  }
  const search = <Search t={t} value={text} set={value => { setText(value); setPage(1) }}
    label={t(tab === 'tasks' ? 'searchT' : 'searchQ')} />
  const empty: Key = tab === 'report' && !summary?.task ? 'emptyReport'
    : keyword || filter !== 'all' ? 'noMatch'
    : tab === 'questions' ? libraries.length ? 'emptySet' : 'noLibraries' : tab === 'tasks' ? 'emptyTasks' : 'noReady'
  const tabs = ['dashboard', 'questions', 'tasks', 'report'] as const
  const board = data && 'totals' in data ? data : undefined
  const limits = [...new Set([3, 6, 10, config.limit, limit, ...(board?.limits ?? [])])].filter(Boolean).sort((a,b) => a-b)
  const reset = () => { setDays(14); setLimit(0); setLibrary('') }
  return <>
    <header>
      <h1>{t('title')}</h1>
      {detail && <button className="re-primary" onClick={back}><Icon name="previous" />{t('back')}</button>}
      {!full && (tab === 'questions' ?
        <><button className="re-batch" data-stage={stage} data-re-tip={batchLabel}
          aria-label={stage ? t('batch') + ' · ' + batchLabel : t('batch')}
          onClick={() => {
            if (stage === 'running') notify('generating')
            else if (batch.job === undefined) batch.sync()
            else show({ kind: 'generate' })
          }} disabled={!state || (!libraries.length && !batch.job)}>
          <Icon name="sparkles" />{t('batch')}
        </button>
        <button className="re-primary" onClick={() => show({ kind: 'save' })} disabled={!state || !libraries.length}>
          <Icon name="add" />{t('add')}
        </button></> : active && !detail ?
        <button aria-label={t('stop')} className="re-primary" onClick={() => show({ kind: 'cancel', task: active })}>
          <Icon name="stop" />{t('stop')} {active.done}/{active.total}
        </button> :
        <button className="re-primary" disabled={!state?.count || !!active} onClick={() => show({ kind: 'run' })}>
          <Icon name="run" />{t('run')}
        </button>)}
    </header>
    <div className="re-tabs">
      {!full && <div role="tablist" aria-label={t('title')}>
        {tabs.map((name, i) => <button key={name} type="button" role="tab" aria-selected={tab === name}
          tabIndex={tab === name ? 0 : -1} id={'re-' + name} aria-controls="re-panel" onKeyDown={e => {
            const k = e.key
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k)) return
            e.preventDefault()
            const next = k === 'Home' ? 0 : k === 'End' ? tabs.length - 1 : (i + (k === 'ArrowLeft' ? tabs.length - 1 : 1)) % tabs.length
            e.currentTarget.parentElement?.querySelectorAll('button')[next].focus()
            openTab(tabs[next])
          }} onClick={() => { if (tab !== name) openTab(name); else if (detail) back(); else update(n => n + 1) }}>
          {t(name)}
        </button>)}
      </div>}
      {tab === 'dashboard' ? <div className="re-controls">
        <Select<Layout> icon="layout" label={t('layout')} value={layout} onChange={setLayout}
          options={(['wide','overview','issues'] as const).map(id => ({ id, name: t(id) }))} />
        <Select icon="book" label={t('library')} value={libraryId} onChange={setLibrary}
          options={[{ id: '', name: t('allLibs') }, ...libraries]} />
        <Select icon="layers" label={t('limit')} value={limit} onChange={setLimit}
          options={[{ id: 0, name: t('allK') }, ...limits.map(id => ({ id, name: 'Top ' + id }))]} />
        <Select icon="calendar" label={t('period')} value={days} onChange={setDays}
          options={[7,14,30].map(id => ({ id, name: t('days', { count: id }) }))} />
        <button type="button" className="re-icon" data-re-tip={t(full ? 'collapse' : 'expand')}
          aria-label={t(full ? 'collapse' : 'expand')} onClick={fullscreen}>
          <Icon size={18} name={full ? 'collapse' : 'expand'} />
        </button>
      </div> : tab !== 'report' && search}
    </div>
    <div role={full ? 'region' : 'tabpanel'} id="re-panel" aria-label={full ? t(layout) : undefined} aria-labelledby={full ? undefined : 're-' + tab} className="re-panel" aria-busy={!data && !error}>
      {summary && <Summary t={t} data={summary} filter={filter}
        chooseFilter={f => { setPage(1); setFilter(f); chooseRun(summary.task?.id) }}
        chooseRun={id => openTab('report', id)}>{search}</Summary>}
      {error ? <div role="alert" className="re-empty">{t(error)}</div>
        : !data ? <Loading t={t} /> : board ? <Board t={t} data={board} layout={layout} full={full}
          available={!!libraries.length} reset={reset} open={() => openTab('questions')} /> : detail ? <Single t={t} data={data as Detail} go={setIndex} />
        : list && <>
          {!list.items.length ? <div className="re-empty" role="status">{t(empty)}</div> :
            <div className="re-scroll" key={[tab, list.page, size, keyword, runId, filter].join('/')}>
              {tab === 'questions' ? <Questions t={t} data={list as List<Question>} open={show} />
                : tab === 'tasks' ? <Tasks t={t} data={list as List<Run>} open={show}
                  view={id => openTab('report', id)} />
                  : <ReportRows t={t} data={list as Report} show={i => { chooseRun((list as Report).task?.id); setIndex(i) }} />}
            </div>}
          {list.total > 0 && <Pager t={t} page={list.page} total={list.total} size={size}
            to={changePage} resize={n => { setSize(n); setPage(1) }} />}
        </>}
    </div>
    {dialog && <Dialog key={dialog.kind === 'generate' ? batch.job?.id : dialog.kind} t={t} batch={batch} dialog={dialog} libraries={libraries} counts={state?.counts ?? {}}
      config={config} close={() => show(undefined)} success={success} notify={notify} />}
    {toast && <Toast key={toast.id} tone={tones[toast.key] ?? 'error'}
      text={toast.count == null ? t(toast.key) : t(toast.key, { count: toast.count })}
      onDone={() => say(queue => queue.filter(item => item.id !== toast.id))} />}
  </>
}
