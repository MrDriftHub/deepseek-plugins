import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Toast, IconWarningOutlineRegular, IconWarningTriangleOutlineRegular, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { DataOperations, SessionDeletionResult } from './api.ts'
import { SessionDeleteDialog } from './SessionDeleteDialog.tsx'
import type { DataKey, DataTranslate, NS } from './locales.ts'
import { buildRows, runSessionBatch, type BatchAction, type BatchResult, type SessionRow } from './model.ts'
import css from './page.css?inline'

type ToastTone = 'success' | 'info' | 'warning' | 'error'
type PageProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & { operations: DataOperations }
type AccessHook = PageProps['useSessionAccess']
const tabs = ['unarchived', 'archived'] as const
type Tab = typeof tabs[number]

export function DataIcon({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor"
    strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 3.5h14v4H3zm1.2 4v9h11.6v-9M8 11h4" />
  </svg>
}

function outcomeKey(result: BatchResult): DataKey {
  if (result.status === 'succeeded') return result.action === 'archive' ? 'archivedDone' : 'restoredDone'
  if (result.failure === 'unconfirmed') return result.action === 'archive' ? 'archiveUnconfirmed' : 'restoreUnconfirmed'
  if (result.failure !== 'unknown') return result.failure
  return result.action === 'archive' ? 'archiveFailed' : 'restoreFailed'
}

const deletionMessages: Record<SessionDeletionResult, DataKey> = {
  deleted: 'deleted',
  deleting: 'deletePending',
  descendants: 'deleteDescendants',
  active: 'active',
  'archive-required': 'deleteArchiveRequired',
  unavailable: 'unavailable',
  disabled: 'deleteDisabled',
  failed: 'deleteFailed',
}

export function DataPage({ operations, t, useRemoteAccess, useSessionAccess }: PageProps) {
  const listWorkspaces = useRemoteAccess('workspace/follow')
  const listSessions = useRemoteAccess('session/list')
  const styleNonce = document.querySelector<HTMLMetaElement>('meta[name="dsh-style-nonce"]')?.content
  return <section className="dm-page">
    <style nonce={styleNonce}>{css}</style>
    <header className="dm-heading"><h1>{t('title')}</h1></header>
    {listWorkspaces && listSessions
      ? <SessionManager {...{ operations, t, useSessionAccess }} />
      : <p className="dm-state" role="status">{t('listFailed')}</p>}
  </section>
}

interface ManagerProps {
  operations: DataOperations
  t: DataTranslate
  useSessionAccess: AccessHook
}

function SessionManager({ operations, t, useSessionAccess }: ManagerProps) {
  const workspaces = useSyncExternalStore(operations.workspaces.subscribe, operations.workspaces.getSnapshot)
  const sessions = useSyncExternalStore(operations.sessions.subscribe, operations.sessions.getSnapshot)
  const [tab, setTab] = useState<Tab>('unarchived')
  const [selectionTab, setSelectionTab] = useState<Tab | null>(null)
  const selecting = selectionTab === tab
  const [selection, setSelection] = useState<ReadonlySet<SessionId>>(() => new Set())
  const [writable, setWritable] = useState<ReadonlySet<SessionId>>(() => new Set())
  const [failures, setFailures] = useState<ReadonlyMap<SessionId, { action: BatchAction; key: DataKey }>>(() => new Map())
  const [changing, setChanging] = useState<{ action: BatchAction; ids: ReadonlySet<SessionId> }>()
  const [busy, setBusy] = useState(false)
  const [sessionReadFailed, setSessionReadFailed] = useState(false)
  const deleteAvailable = useSyncExternalStore(
    operations.deletionAvailability.subscribe, operations.deletionAvailability.getSnapshot,
  )
  const [deleteTarget, setDeleteTarget] = useState<{ row: SessionRow; trigger: HTMLButtonElement } | null>(null)
  const [retiring, setRetiring] = useState<ReadonlyMap<SessionId, 'deleted' | 'deleting'>>(() => new Map())
  const [notice, setNotice] = useState<{ text: string; tone: ToastTone; id: number }>()
  const noticeId = useRef(0)
  const lifetime = useRef<AbortController | null>(null)
  const inFlight = useRef(false)
  const selectAll = useRef<HTMLInputElement>(null)
  const selectButton = useRef<HTMLButtonElement>(null)
  const tabButtons = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})
  const returnFocus = useRef<{ tab: Tab; control: 'select-all' | 'toolbar' } | null>(null)
  const prefix = useId()

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    if (operations.sessions.getSnapshot().phase === 'pending') {
      const settled = () => {
        if (!controller.signal.aborted) setSessionReadFailed(operations.sessions.getSnapshot().phase === 'pending')
      }
      void operations.refreshSessions().then(settled, settled)
    }
    return () => controller.abort()
  }, [operations])

  const allRows = useMemo(() => buildRows(workspaces, sessions), [workspaces, sessions])
  const visibleRows = useMemo(() => allRows.filter(row => row.archived === (tab === 'archived')
    && retiring.get(row.id) !== 'deleted'), [allRows, tab, retiring])
  const selectableRows = visibleRows.filter(row => writable.has(row.id) && !retiring.has(row.id))
  const selected = selecting ? selectableRows.filter(row => selection.has(row.id)) : []
  const allSelected = selectableRows.length > 0 && selected.length === selectableRows.length
  const action = tab === 'archived' ? 'restore' : 'archive'
  const loaded = workspaces.phase === 'ready' && sessions.phase === 'ready'
  const tableReady = loaded && (tab !== 'archived' || deleteAvailable !== undefined)
  const failed = !loaded && (workspaces.state === 'error' || (sessions.phase === 'pending' && sessionReadFailed))

  useEffect(() => {
    if (!loaded) return
    const controller = new AbortController()
    const stop = operations.readMissingMetadata(controller.signal)
    return () => { controller.abort(); stop() }
  }, [operations, loaded])

  useLayoutEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selected.length > 0 && !allSelected
    const focus = returnFocus.current
    if (busy || focus === null) return
    returnFocus.current = null
    if (focus.tab !== tab) return
    const target = focus.control === 'select-all' ? selectAll.current : selectButton.current
    if (target && !target.disabled) target.focus()
    else tabButtons.current[tab]?.focus()
  }, [selecting, selected.length, allSelected, tab, busy])

  const reportWritable = useCallback((id: SessionId, allowed: boolean) => {
    setWritable(current => {
      if (current.has(id) === allowed) return current
      const next = new Set(current)
      if (allowed) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  function exitSelection(focus: boolean) {
    if (focus) returnFocus.current = { tab, control: 'toolbar' }
    setSelectionTab(null)
    setSelection(new Set())
  }

  function switchTab(next: Tab, focus: boolean) {
    if (deleteTarget || next === tab) return
    returnFocus.current = null
    setTab(next)
    if (focus) tabButtons.current[next]?.focus()
  }

  function toggle(id: SessionId) {
    setSelection(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function showNotice(text: string, tone: ToastTone = 'success') {
    setNotice({ text, tone, id: ++noticeId.current })
  }

  async function changeRows(rows: readonly SessionRow[], batch: boolean) {
    const signal = lifetime.current?.signal
    if (!signal || signal.aborted || inFlight.current || rows.length === 0) return
    inFlight.current = true
    setBusy(true)
    setChanging({ action, ids: new Set(rows.map(row => row.id)) })
    setFailures(current => {
      const next = new Map(current)
      for (const row of rows) next.delete(row.id)
      return next
    })
    const outcomes: BatchResult[] = []
    try {
      await runSessionBatch(action, rows, operations.change, result => {
        outcomes.push(result)
        setChanging(current => {
          if (!current) return current
          const ids = new Set(current.ids)
          ids.delete(result.row.id)
          return { ...current, ids }
        })
        if (result.status === 'failed') setFailures(current => new Map(current)
          .set(result.row.id, { action, key: outcomeKey(result) }))
      }, signal)
      if (signal.aborted) return
      const succeeded = outcomes.filter(result => result.status === 'succeeded')
      const rejected = outcomes.filter(result => result.status === 'failed')
      setSelection(current => {
        const next = new Set(current)
        for (const { row } of succeeded) next.delete(row.id)
        return next
      })

      if (!batch) {
        const result = outcomes[0]
        if (result) showNotice(t(outcomeKey(result)), result.status === 'succeeded' ? 'success'
          : result.failure === 'unconfirmed' ? 'warning' : 'error')
        if (succeeded.length > 0 && !selecting) returnFocus.current = { tab, control: 'toolbar' }
        return
      }

      if (rejected.length > 0) {
        const unconfirmed = rejected.filter(result => result.failure === 'unconfirmed').length
        const counts = { succeeded: succeeded.length, failed: rejected.length - unconfirmed, unconfirmed }
        showNotice(t(unconfirmed > 0 ? 'batchUnconfirmed' : 'batchPartial', counts), 'error')
      } else {
        showNotice(t(action === 'archive' ? 'archiveCount' : 'restoreCount', { count: succeeded.length }))
        exitSelection(true)
      }
    } finally {
      inFlight.current = false
      if (!signal.aborted) {
        setChanging(undefined)
        setBusy(false)
      }
    }
  }

  function openDelete(row: SessionRow, trigger: HTMLButtonElement) {
    if (inFlight.current || !deleteAvailable || !row.archived || !writable.has(row.id) || retiring.has(row.id)) return
    setNotice(undefined)
    setDeleteTarget({ row, trigger })
  }

  function closeDelete() {
    setNotice(undefined)
    setDeleteTarget(null)
  }

  const returnDeleteFocus = useCallback(() => {
    const target = selectAll.current ?? selectButton.current
    if (target && !target.disabled) target.focus()
    else tabButtons.current.archived?.focus()
  }, [])

  const deleteAllowed = deleteAvailable === true && deleteTarget !== null && selectableRows.some(row => row.id === deleteTarget.row.id)

  async function confirmDelete() {
    const signal = lifetime.current?.signal
    if (!deleteAllowed || !deleteTarget || !signal || signal.aborted || inFlight.current) return
    const id = deleteTarget.row.id
    inFlight.current = true
    setBusy(true)
    setNotice(undefined)
    try {
      const result = await operations.deleteSession(id, signal)
      if (signal.aborted) return
      if (result === 'deleted' || result === 'deleting') {
        setRetiring(current => new Map(current).set(id, result))
        setSelection(current => {
          const next = new Set(current)
          next.delete(id)
          return next
        })
        setDeleteTarget(null)
        showNotice(t(deletionMessages[result]), result === 'deleted' ? 'success' : 'info')
        void operations.refreshSessions().catch(() => {})
      } else {
        showNotice(t(deletionMessages[result]), 'error')
      }
    } finally {
      inFlight.current = false
      if (!signal.aborted) setBusy(false)
    }
  }

  const formatter = useMemo(() => new Intl.DateTimeFormat(t('dateLocale'), {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }), [t])

  const toast = notice && (
    <Toast key={notice.id} text={notice.text} tone={notice.tone === 'success' ? 'success' : undefined}
      icon={notice.tone === 'info' ? <IconInfoOutlineRegular />
        : notice.tone === 'warning' ? <IconWarningTriangleOutlineRegular /> : <IconWarningOutlineRegular />}
      onDone={() => setNotice(undefined)} />
  )

  return <>
    <div className="dm-tabs" role="tablist" aria-label={t('title')}>
      {tabs.map(item => <button key={item} type="button" role="tab"
        ref={node => { tabButtons.current[item] = node }}
        id={`${prefix}-${item}`} aria-controls={`${prefix}-panel`}
        aria-selected={tab === item} tabIndex={tab === item ? 0 : -1}
        onClick={() => switchTab(item, false)}
        onKeyDown={event => {
          const next = event.key === 'Home' ? 'unarchived'
            : event.key === 'End' ? 'archived'
              : event.key === 'ArrowLeft' || event.key === 'ArrowRight'
                ? (item === 'archived' ? 'unarchived' : 'archived') : undefined
          if (next) {
            event.preventDefault()
            switchTab(next, true)
          }
        }}>{t(item)}</button>)}
    </div>
    <div className="dm-content" role="tabpanel" tabIndex={0} id={`${prefix}-panel`}
      aria-labelledby={`${prefix}-${tab}`} aria-busy={busy || (!tableReady && !failed)}>
      {tableReady ? <>
        <div className="dm-toolbar" data-selecting={selecting}>
          <p className="dm-count" role="status">{selecting
            ? t('selected', { count: selected.length })
            : t('count', { count: visibleRows.length })}</p>
          <div className="dm-toolbar-actions">
            {selecting ? <>
              <button type="button" disabled={busy} onClick={() => exitSelection(true)}>{t('cancel')}</button>
              <button type="button" className="dm-primary" disabled={busy || selected.length === 0}
                aria-label={t(action === 'archive' ? 'archiveBatch' : 'restoreBatch', { count: selected.length })}
                onClick={() => void changeRows(selected, true)}>{t(action)}</button>
            </> : <button ref={selectButton} type="button" disabled={busy || selectableRows.length === 0}
              onClick={() => {
                returnFocus.current = { tab, control: 'select-all' }
                setSelectionTab(tab)
                setSelection(new Set())
              }}>{t('multiSelect')}</button>}
          </div>
        </div>
        {visibleRows.length === 0
          ? <p className="dm-state">{t(tab === 'archived' ? 'noArchived' : 'noUnarchived')}</p>
          : <div className="dm-table" data-tab={tab}
            tabIndex={0} role="region" aria-label={t(tab)}>
            <table aria-label={t(tab)}>
              <thead><tr>
                {selecting && <th className="dm-check" scope="col" aria-label={t('selection')}>
                  <input type="checkbox" ref={selectAll} checked={allSelected} disabled={busy || selectableRows.length === 0}
                    aria-label={t('selectAll')} onChange={() => setSelection(allSelected
                      ? new Set()
                      : new Set(selectableRows.map(row => row.id)))} />
                </th>}
                <th className="dm-title" scope="col">{t('sessionTitle')}</th>
                <th className="dm-workspace" scope="col">{t('workspace')}</th>
                <th className="dm-activity" scope="col" aria-sort="descending">{t('activity')}</th>
                <th className="dm-actions" scope="col">{t('actions')}</th>
              </tr></thead>
              <tbody>{visibleRows.map(row => {
                const failure = failures.get(row.id)
                return <SessionRowItem key={row.id}
                  {...{ row, action, t, busy, selecting, formatter, useSessionAccess, reportWritable }}
                  failure={failure?.action === action ? failure.key : undefined}
                  checked={writable.has(row.id) && selection.has(row.id)}
                  changing={changing?.ids.has(row.id) ? changing.action : undefined}
                  deleting={retiring.get(row.id) === 'deleting'}
                  remove={deleteAvailable && row.archived ? trigger => openDelete(row, trigger) : undefined}
                  toggle={() => toggle(row.id)} change={() => void changeRows([row], false)} />
              })}</tbody>
            </table>
          </div>}
      </> : failed
        ? <p className="dm-state" role="alert">{t('listFailed')}</p>
        : <div className="dm-skeleton" role="status" aria-label={t('loading')} />}
    </div>
    {deleteTarget
      ? <SessionDeleteDialog title={deleteTarget.row.title ?? t('untitled')} trigger={deleteTarget.trigger} allowed={deleteAllowed}
        busy={busy} t={t} onClose={closeDelete} onConfirm={() => void confirmDelete()} onMissingTrigger={returnDeleteFocus}>
        {notice && <p role="alert" className="dm-row-error">{notice.text}</p>}
      </SessionDeleteDialog>
      : toast}
  </>
}

function SessionRowItem({ row, action, t, busy, selecting, formatter, useSessionAccess, reportWritable, failure, checked, changing, deleting, toggle, change, remove }: {
  row: SessionRow
  action: BatchAction
  t: DataTranslate
  busy: boolean
  selecting: boolean
  formatter: Intl.DateTimeFormat
  useSessionAccess: AccessHook
  reportWritable(id: SessionId, allowed: boolean): void
  failure?: DataKey
  checked: boolean
  changing?: BatchAction
  deleting: boolean
  toggle(): void
  change(): void
  remove?: (trigger: HTMLButtonElement) => void
}) {
  const canChange = useSessionAccess(row.id, action === 'restore' ? 'workspace/unarchiveSession' : 'workspace/archiveSession')
  useLayoutEffect(() => {
    if (!canChange) return
    reportWritable(row.id, true)
    return () => reportWritable(row.id, false)
  }, [row.id, canChange, reportWritable])
  if (deleting && !canChange) return null
  const unavailable = busy || deleting || !canChange
  const title = row.title ?? t('untitled')
  const workspace = row.workspaceTitle ?? t('unassigned')
  const activity = row.updatedAt === undefined ? undefined : new Date(row.updatedAt)
  return <tr data-selected={selecting && checked}>
    {selecting && <td className="dm-check">
      <input type="checkbox" checked={checked} disabled={unavailable} aria-label={t('selectRow', { title })} onChange={toggle} />
    </td>}
    <th className="dm-title" scope="row">
      <span className="dm-cell-text" title={title}>{title}</span>
      {failure && <span className="dm-row-error">{t(failure)}</span>}
      {changing && <span className="dm-row-status">{t(changing === 'archive' ? 'archiving' : 'restoring')}</span>}
      {deleting && <span className="dm-row-status">{t('deleting')}</span>}
    </th>
    <td className="dm-workspace"><span className="dm-cell-text" title={workspace}>{workspace}</span></td>
    <td className="dm-activity">{activity && Number.isFinite(activity.valueOf())
      ? <time dateTime={activity.toISOString()}>{formatter.format(activity)}</time>
      : t('unknownActivity')}</td>
    <td className="dm-actions">
      <div className="dm-row-actions">
        <button type="button" disabled={unavailable} aria-label={t(action === 'archive' ? 'archiveRow' : 'restoreRow', { title })}
          onClick={change}>{t(action)}</button>
        {remove && canChange && <button type="button" className="dm-delete-action" disabled={unavailable}
          aria-label={t('deleteRow', { title })} onClick={event => remove(event.currentTarget)}>{t('delete')}</button>}
      </div>
    </td>
  </tr>
}
