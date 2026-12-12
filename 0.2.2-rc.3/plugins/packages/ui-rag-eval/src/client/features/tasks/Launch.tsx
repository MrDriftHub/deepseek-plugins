import { useEffect, useState, type FormEvent } from 'react'
import { useDebounced, useQuery, useSearchPage, type Boot, type Mode, type Named, type Replay, type Run, type Sampling } from '../../shared/api'
import { Icon, Search, Select } from '../../shared/Controls'
import { useDialog, type DialogProps } from '../../shared/useDialog'
import type { Key, Translate } from '../../shared/locales'

const strategies: Sampling[] = ['stratified', 'random', 'documents', 'specific', 'incremental', 'full']
const modes: Mode[] = ['hybrid', 'vector', 'text']
interface Choice extends Named { library: string; document?: string; count?: number }
interface Options { items: Choice[]; total: number; page: number }

function Picker({ t, strategy, libraryIds, picked, change, notify }: {
  t: Translate; strategy: 'specific' | 'documents'; libraryIds?: string[]; picked: Choice[]
  change(value: Choice[]): void; notify(key: Key): void
}) {
  const [text, setText] = useState('')
  const [only, setOnly] = useState(false)
  const keyword = useDebounced(only ? '' : text, 180)
  const [page, setPage] = useSearchPage(only ? text.trim() : keyword)
  const pageSize = 5
  const questions = strategy === 'specific'
  const { data, previous, error } = useQuery<Options>(only ? null : {
    action: 'candidates', strategy, libraryIds, keyword, page, pageSize,
  })
  useEffect(() => { if (error) notify(error) }, [error, notify])
  const selected = new Set(picked.map(q => q.id))
  const visible = only ? picked.filter(q => q.name.toLowerCase().includes(text.trim().toLowerCase())) : []
  // This picker is keyed by strategy and library selection. Never carry
  // results across scopes or allow actions on an outdated page.
  const pending = !only && !error && (!data || keyword !== text.trim())
  const result = data ?? previous
  const total = only ? visible.length : result?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const current = only ? Math.min(page, pages) : result?.page ?? 1
  const items = only ? visible.slice((current - 1) * pageSize, current * pageSize)
    : result?.items
  const switchView = (pickedOnly: boolean) => { setOnly(pickedOnly); setText(''); setPage(1) }
  return <section className="re-picks" aria-label={t(strategy)}>
    <div className="re-pick-tools" onKeyDown={e => {
      if (e.target instanceof HTMLInputElement) {
        if (e.key === 'Enter') e.preventDefault()
        if (e.key === 'Escape' && text) e.stopPropagation()
      }
    }}>
      <Search label={t(questions ? 'searchQ' : 'searchDoc')} value={text} set={setText} t={t} />
      <button type="button" aria-pressed={only} disabled={!only && !picked.length}
        onClick={() => switchView(!only)}>{t(only ? 'showAll' : 'showPicked', { count: picked.length })}</button>
      <button type="button" className="re-icon" aria-label={t('clear')} data-re-tip={t('clear')} disabled={!picked.length}
        onClick={() => { change([]); switchView(false) }}><Icon name="close" size={14} /></button>
    </div>
    <div className="re-pick-list" aria-busy={pending}>
      {items?.length ? items.map(item => <label key={item.id}
        data-re-tip={pending ? undefined : [item.name, item.library, item.document].filter(Boolean).join(' · ')}>
        <input type="checkbox" disabled={pending} checked={selected.has(item.id)} onChange={e => {
          if (e.target.checked && picked.length >= 2000) { notify('pickLimit'); return }
          if (!e.target.checked && picked.length === 1 && only) switchView(false)
          change(e.target.checked ? [...picked, item] : picked.filter(q => q.id !== item.id))
        }} />
        <span>{item.name}</span>
        {item.count != null && <small>{t('taskCount', { count: item.count })}</small>}
      </label>) : error ? <small>{t(error)}</small> : !items ? <div className="re-bones" aria-label={t('loading')} />
        : <small>{t('noMatch')}</small>}
    </div>
    <div className="re-pick-nav">
      <small>{t('rows', { count: total })}</small>
      <button type="button" className="re-icon" disabled={pending || current <= 1} aria-label={t('previous')}
        onClick={() => setPage(current-1)}><Icon name="previous" /></button>
      <small>{current} / {pages}</small>
      <button type="button" className="re-icon" disabled={pending || current >= pages} aria-label={t('next')}
        onClick={() => setPage(current+1)}><Icon name="next" /></button>
    </div>
  </section>
}

type Source = { task: Run; action: Replay }
export function Launch({ libraries, counts, config, source, ...props }: Boot & DialogProps & {
  counts: Record<string, number>; source?: Source
}) {
  const { t, close, notify } = props
  const { id, form, busy, send, trap } = useDialog(props)
  const [selection, select] = useState<string[]>()
  const [method, setMethod] = useState<Sampling>('stratified')
  const [amount, setAmount] = useState('100')
  const [picked, change] = useState<Choice[]>([])
  const [mode, setMode] = useState(source?.task.mode ?? config.mode)
  const [limit, setLimit] = useState(source?.task.limit ?? config.limit)
  const max = (m: Mode) => Math.min(50, m === 'vector' ? 50 : config.textCandidates,
    m === 'text' ? 50 : config.vectorCandidates)
  const choices = [...new Set([1, 3, 6, 10, 20, config.limit, max(mode), limit])].filter(n => n <= max(mode)).sort((a,b) => a - b)
  const enabled = libraries.filter(l => l.enabled)
  const chosen = source ? source.task.scope.libraries : selection ? enabled.filter(l => selection.includes(l.id)) : enabled
  const count = chosen.reduce((n, lib) => n + (counts[lib.id] || 0), 0)
  const scopeName = !enabled.length ? t('noEnabled') : !selection && !source ? t('all')
    : chosen.map(lib => lib.name).join('、') || t('choose')
  const strategy = source?.action ?? method
  const sample = strategy === 'stratified' || strategy === 'random'
  const sourceRunId = source?.task.id
  const ids = picked.map(q => q.id)
  const body = { strategy, mode, limit, libraryIds: selection, sourceRunId,
    sampleSize: sample ? +amount : undefined, questionIds: strategy === 'specific' ? ids : undefined,
    documentIds: strategy === 'documents' ? ids : undefined }
  const preview = strategy === 'incremental' && chosen.length > 0
  const { data, error } = useQuery<{ total: number }>(preview ? { action: 'estimate', ...body } : null)
  useEffect(() => { if (error) notify(error) }, [error, notify])
  const total = source ? replaySize(source, count) : sample ? Math.min(+amount, count)
    : strategy === 'specific' ? picked.length : strategy === 'documents' ? picked.reduce((n, q) => n + (q.count ?? 0), 0)
    : preview ? data?.total : count
  const valid = !sample || (Number.isInteger(+amount) && +amount > 0 && +amount <= 2147483647)
  const canRun = !!chosen.length && !!total && valid && !busy && limit <= max(mode)
  function submit(e: FormEvent) {
    e.preventDefault()
    if (canRun) void send({ action: 'run', ...body, expectedCount: total }, 'startFailed')
  }
  return <div className="re-shade" onMouseDown={e => { if (e.target === e.currentTarget && !busy) close() }}>
    <form role="dialog" aria-modal="true" aria-labelledby={id} className="re-dialog re-launch" ref={form}
      onSubmit={submit} onKeyDown={trap} aria-busy={busy}>
      <header><h2 id={id}>{t(source?.action ?? 'launch')}</h2>
        <button type="button" aria-label={t('close')} className="re-icon" disabled={busy} onClick={close}><Icon name="close" /></button>
      </header>
      <fieldset className="re-settings" disabled={busy}>
        <div className="re-field">
          <div className="re-scope-label">{t('scope')}{!source && <><small>{t('multi')}</small>
            <small>{t('taskCount', { count })}</small></>}</div>
          {source ? <input aria-label={t('scope')} data-re-tip={scopeName} value={scopeName} disabled /> :
            <Select label={t('scope')} value={selection?.[0] ?? ''} onChange={value => {
              select(ids => !value ? undefined : ids?.includes(value) ? ids.filter(item => item !== value) : [...(ids ?? []), value])
              change([])
            }} options={enabled.length ? [{ id: '', name: t('all') }, ...enabled] : []}
            multiple={{ values: selection ?? [''], display: scopeName }} />}
        </div>
        {!source && <div className={sample ? 're-pair' : undefined}>
          <div className="re-field">{t('strategy')}
            <Select label={t('strategy')} value={method} onChange={value => { setMethod(value); change([]) }}
              options={strategies.map(id => ({ id, name: t(id) }))} />
          </div>
          {sample && <label className="re-field">{t('amount')}
            <input type="number" required min={1} max={2147483647} step={1} value={amount}
              onChange={e => setAmount(e.target.value)} />
          </label>}
        </div>}
        {(strategy === 'specific' || strategy === 'documents') && !!chosen.length &&
          <Picker key={strategy + selection} t={t} strategy={strategy} libraryIds={selection} picked={picked} change={change} notify={notify} />}
        <div className="re-pair">
          <div className="re-field">{t('method')}
            <Select label={t('method')} value={mode} options={modes.map(id => ({ id, name: t(id) }))}
              onChange={method => { setMode(method); setLimit(Math.min(max(method), limit)) }} />
          </div>
          <div className="re-field">{t('limit')}
            <Select label={t('limit')} value={limit} onChange={setLimit} options={choices.map(id => ({ id, name: 'Top ' + id }))} />
          </div>
        </div>
      </fieldset>
      <div className="re-buttons">
        <small role="status" aria-busy={total == null && !error} data-re-tip={t('matchHelp')}>
          {error ? t(error) : total == null ? <span className="re-bones" aria-label={t('loading')} />
          : t('willRun', { count: valid ? total : 0 })}</small>
        <button type="button" data-cancel="" disabled={busy} onClick={close}>{t('cancel')}</button>
        <button type="submit" className="re-primary" disabled={!canRun}>{t('run')}</button>
      </div>
    </form>
  </div>
}

function replaySize({ task, action }: Source, count: number) {
  if (action === 'resample') return Math.min(task.requested ?? task.total, count)
  if (action === 'missed') return task.evaluated - task.hits
  if (action === 'retry') return task.errors
  if (action === 'resume') return task.total - task.done
  return task.total
}
