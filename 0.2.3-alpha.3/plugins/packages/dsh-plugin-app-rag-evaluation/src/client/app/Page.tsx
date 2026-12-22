import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { monitorTabs, useDebounced, useQuery, useSearchPage, type Access, type Boot, type Data, type Filter, type List,
  type Question, type Report, type Run, type Tab } from '../shared/api'
import { Toast, IconWarningOutlineRegular, IconWarningTriangleOutlineRegular, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { useGeneration } from '../features/dataset/useGeneration'
import { Board, type Layout } from '../features/dashboard/Board'
import { Hints, Icon, Loading, Pager, Search, Select } from '../shared/Controls'
import { Dialog, type DialogState } from './Dialogs'
import { Questions } from '../features/dataset/Questions'
import { Tasks } from '../features/tasks/Tasks'
import { ReportHistory, ReportRows, Summary } from '../features/report/Report'
import { Single } from '../features/report/Detail'
import { QuestionNavigation } from '../features/report/QuestionNavigation'
import { useMonitor } from '../features/monitor/Monitor'
import { Tabs, visibleTabs } from './Tabs'
import { ViewPanel } from './ViewPanel'
import type { Key, Translate } from '../shared/locales'

const tones: Partial<Record<Key, 'success' | 'warning' | 'info'>> = {
  added: 'success', saved: 'success', deleted: 'success', started: 'success', stopped: 'success',
  batchReady: 'success', generating: 'info', partialSearch: 'warning', batchStatusError: 'warning',
}

export function Launcher() {
  return <Icon name="logo" size={16} />
}

type PageProps = PropsRenderFactories & {
  t: Translate
  revision: string
  access: Access
  settings: { subscribe(update: () => void): () => void; current(): 'rag.settings' | undefined }
}

export function Page({ t, revision, access, settings, renderFactorySlot }: PageProps) {
  const slot = useSyncExternalStore(settings.subscribe, settings.current)
  const renderSettings = access.settings && slot ? () => renderFactorySlot(slot, {}) : undefined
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
  return <main ref={ref} className="rag-eval">
    <DatasetPage t={t} access={access} key={revision} panel={ref} renderSettings={renderSettings} />
    <Hints panel={ref} />
  </main>
}
type PanelProps = {
  t: Translate
  access: Access
  panel: React.RefObject<HTMLElement>
  renderSettings?: () => ReactNode
}

function DatasetPage({ t, panel, access, renderSettings }: PanelProps) {
  const { data, error } = useQuery<Boot>(access.visible ? { action: 'libraries' } : null)
  if (!data && access.visible && !(error && renderSettings)) return <>
    <header><h1>{t('title')}</h1></header>
    {error ? <div className="re-empty" role="status">{t(error)}</div> : <Loading t={t} />}
  </>
  const tabs = data ? visibleTabs(access) : []
  if (renderSettings) tabs.push('settings')
  if (!tabs.length) return <div className="re-empty" role="status">{t(error ?? 'monitorDenied')}</div>
  return <Workspace t={t} panel={panel} tabs={tabs} access={access} renderSettings={renderSettings} boot={data} />
}

const noMonitoring = { global: false, libraries: [] }
function Workspace({ t, boot, panel, access, tabs, renderSettings }: PanelProps & { tabs: Tab[]; boot?: Boot }) {
  const { config = {}, libraries = [], monitoring = noMonitoring } = boot ?? {}
  const [selected, setTab] = useState<Tab>(tabs[0])
  const tab = tabs.includes(selected) ? selected : tabs[0]
  useEffect(() => { if (selected !== tab) setTab(tab) }, [tab, selected])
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
  const [size, setSize] = useState(50)
  const [text, setText] = useState('')
  const keyword = useDebounced(text, 180)
  const [page, setPage] = useSearchPage(keyword)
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
  const tone = toast && tones[toast.key]
  const batch = useGeneration(notify, !!boot && access.generate)
  const stage = batch.busy ? 'running' : batch.job?.status
  const batchLabel = stage === 'running' ? t('generating') : batch.job?.status === 'ready' ? t('batchPending', { count: batch.job.made })
    : batch.job?.status === 'failed' ? t(batch.job.error) : t('batch')
  const detail = tab === 'report' && index != null
  const kind = monitorTabs.find(name => name === tab)
  const monitor = useMonitor(t, kind, monitoring)
  const payload = kind || tab === 'settings' ? null : tab === 'dashboard' ? { action: tab, libraryId: libraryId || undefined, days, limit: limit || undefined }
    : detail ? { action: 'detail', keyword, filter, runId, index } : {
    action: tab, keyword, page, pageSize: size, ...(tab === 'report' ? { runId, filter } : {}),
  }
  const { data: current, previous, error } = useQuery<Data>(payload, version, !detail)
  const data = current ?? previous
  const pending = !error && (!current || text.trim() !== keyword)
  const last = useRef<Pick<Data, 'active' | 'count' | 'counts'>>()
  useEffect(() => {
    if (data) last.current = { active: data.active, count: data.count, counts: data.counts }
    if (error) last.current = undefined
  }, [data, error])
  const state = error ? undefined : data || last.current
  const list = data && 'items' in data ? data : undefined
  const summary = data && 'history' in data ? data : undefined
  const active = state?.active
  const openTab = (next: Tab, id?: string) => {
    if (!tabs.includes(next)) return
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
    if (action === 'run') { openTab(access.report ? 'report' : 'tasks', id); notify('started') }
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
  const search = <Search t={t} value={text} set={setText}
    label={t(tab === 'tasks' ? 'searchT' : 'searchQ')} />
  const empty: Key = tab === 'report' && !summary?.task ? 'emptyReport'
    : keyword || filter !== 'all' ? 'noMatch'
    : tab === 'questions' ? libraries.length ? 'emptySet' : 'noLibraries' : tab === 'tasks' ? 'emptyTasks' : 'noReady'
  const question = data && 'row' in data ? data : undefined
  const view = kind ? monitor : {
    pending, switching: !data && !error, error,
    scrollKey: !pending && list ? JSON.stringify([tab, list.page, list.pageSize, keyword, runId, filter]) : undefined,
  }
  const board = data && 'totals' in data ? data : undefined
  const limits = [...new Set([3, 6, 10, config.limit ?? 0, limit, ...(board?.limits ?? [])])].filter(Boolean).sort((a,b) => a-b)
  const reset = () => { setDays(14); setLimit(0); setLibrary('') }
  // Settings come from the RAG slot. Never retain its form as a pending evaluation result.
  if (tab === 'settings') return <>
    <header><h1>{t('title')}</h1></header>
    <div className="re-tabs">
      <Tabs t={t} value={tab} tabs={tabs} select={next => { if (next !== tab) openTab(next) }} />
    </div>
    <div id="re-panel" className="re-panel" role="tabpanel" aria-labelledby="re-settings">
      {renderSettings?.()}
    </div>
  </>
  return <>
    <header>
      <h1>{t('title')}</h1>
      {!full && (kind ? monitor.actions : tab === 'questions' ?
        <>{access.generate && <button className="re-batch" data-stage={stage} data-re-tip={batchLabel}
          aria-label={stage ? t('batch') + ' · ' + batchLabel : t('batch')}
          onClick={() => {
            if (stage === 'running') notify('generating')
            else if (batch.job === undefined) batch.sync()
            else show({ kind: 'generate' })
          }} disabled={!state || (!libraries.length && !batch.job)}>
          <Icon name="sparkles" />{t('batch')}
        </button>}
        {access.edit && <button className="re-primary" onClick={() => show({ kind: 'save' })} disabled={!state || !libraries.length}>
          <Icon name="add" />{t('add')}
        </button>}</> : active && !detail ? access.cancel &&
        <button aria-label={t('stop')} className="re-primary" onClick={() => show({ kind: 'cancel', task: active })}>
          <Icon name="stop" />{t('stop')} {active.done}/{active.total}
        </button> : access.create &&
        <button className="re-primary" disabled={!state?.count || !!active} onClick={() => show({ kind: 'run' })}>
          <Icon name="run" />{t('run')}
        </button>)}
    </header>
    <div className="re-tabs">
      {!full && <Tabs t={t} value={tab} tabs={tabs}
        select={next => {
          if (tab !== next) openTab(next)
          else if (detail) back()
          else if (!kind) update(n => n + 1)
        }} />}
      {kind ? monitor.controls : detail ? <QuestionNavigation t={t} index={index}
        total={question?.total} back={back} go={setIndex} /> : tab === 'dashboard' ? <div className="re-controls re-dashboard-controls">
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
      </div> : tab === 'report' ? summary && <ReportHistory t={t} data={summary} selected={runId}
        chooseRun={id => openTab('report', id)} /> : search}
    </div>
    <ViewPanel t={t} name={detail ? 'detail' : tab} fullscreenLabel={full ? t(layout) : undefined}
      scrollKey={view.scrollKey} scopeKey={kind ? monitor.scopeKey : undefined}
      pending={view.pending} switching={view.switching} error={view.error}>
      {kind && monitor.content}
      {summary && <Summary t={t} data={summary} filter={filter}
        chooseFilter={f => { setPage(1); setFilter(f); chooseRun(runId ?? summary.task?.id) }}>{search}</Summary>}
      {board ? <Board t={t} data={board} layout={layout} full={full}
          available={!!libraries.length} reset={reset} open={access.questions ? () => openTab('questions') : undefined} /> : question ? <Single t={t} data={question} />
        : list && <>
          {!list.items.length ? <div className="re-empty" role="status">{t(empty)}</div> :
            <div className="re-scroll" key={tab} aria-disabled={pending || undefined}>
              {tab === 'questions' ? <Questions editable={access.edit} t={t} data={list as List<Question>} open={show} />
                : tab === 'tasks' ? <Tasks access={access} t={t} data={list as List<Run>} open={show}
                  view={id => openTab('report', id)} />
                  : <ReportRows t={t} data={list as Report} show={i => { chooseRun((list as Report).task?.id); setIndex(i) }} />}
            </div>}
          {list.total > 0 && <Pager t={t} page={list.page} total={list.total} size={list.pageSize}
            to={changePage} resize={n => { setSize(n); setPage(1) }} />}
        </>}
    </ViewPanel>
    {dialog && <Dialog key={dialog.kind === 'generate' ? batch.job?.id : dialog.kind} t={t} batch={batch} dialog={dialog} libraries={libraries} counts={state?.counts ?? {}}
      config={config} close={() => show(undefined)} success={success} notify={notify} />}
    {toast && <Toast key={toast.id} tone={tone === 'success' ? 'success' : undefined}
      icon={tone === 'info' ? <IconInfoOutlineRegular />
        : tone === 'warning' ? <IconWarningTriangleOutlineRegular /> : <IconWarningOutlineRegular />}
      text={toast.count == null ? t(toast.key) : t(toast.key, { count: toast.count })}
      onDone={() => say(queue => queue.filter(item => item.id !== toast.id))} />}
  </>
}
