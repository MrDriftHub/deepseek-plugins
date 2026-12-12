import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Fault, request, useDebounced, useQuery, type Body, type Config, type Documents, type Library, type Replay, type Named, type Question, type Run } from './api'
import { Icon, Select, usePosition } from './Controls'
import { Launch } from './Launch'
import { useDialog } from './useDialog'
import type { Generation, Preview } from './useGeneration'
import type { Key, Translate } from './locales'

export type DialogState =
  | { kind: 'save'; row?: Question }
  | { kind: 'generate' }
  | { kind: 'run'; source?: { task: Run; action: Replay } }
  | { kind: 'remove'; row: Question }
  | { kind: 'cancel' | 'removeRun'; task: Run }

interface PickerProps {
  t: Translate; label?: Key; libraryId: string; selected?: Named; set(doc?: Named): void
  error: boolean; notify(key: Key): void
}
function DocumentPicker({ t, label = 'document', libraryId, selected, set, error, notify }: PickerProps) {
  const [input, setInput] = useState(selected?.name ?? '')
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(-1)
  const [items, setItems] = useState<Named[]>([])
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const box = useRef<HTMLDivElement>(null), popup = useRef<HTMLDivElement>(null)
  const ref = useRef<HTMLInputElement>(null)
  const id = useId()
  const query = selected ? '' : input.trim()
  const keyword = useDebounced(query, 200)
  usePosition(open, box, popup, 'input')
  useEffect(() => {
    if (!open || query !== keyword) return
    const controller = new AbortController()
    setLoading(true)
    setFailed(false)
    request<Documents>({ action: 'documents', pageSize: 20, libraryId, keyword, page }, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return
        const merge = (old: Named[]) => [...new Map([...old, ...data.items].map(d => [d.id, d])).values()]
        setItems(old => merge(page === 1 ? [] : old))
        setMore(data.more)
        if (data.incomplete) notify('partialSearch')
      }).catch(() => {
        if (!controller.signal.aborted) { setFailed(true); setMore(false); notify('docError') }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [libraryId, keyword, query, page, open, notify])
  useEffect(() => {
    if (open && index >= 0) popup.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, index])
  function reset() {
    setIndex(-1)
    setItems([])
    setMore(false)
    setFailed(false)
    setLoading(true)
    setPage(1)
  }
  function show() {
    if (open) return
    reset()
    setOpen(true)
  }
  function choose(doc: Named) {
    set(doc)
    setInput(doc.name)
    setOpen(false)
    ref.current?.focus()
  }
  function drive(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      show()
      if (items.length) {
        if (e.key === 'ArrowDown' && index === items.length - 1 && more && !loading) setPage(page + 1)
        setIndex(Math.max(0, Math.min(items.length - 1, index + (e.key === 'ArrowUp' ? -1 : 1))))
      }
    } else if (open && e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      setOpen(false)
    } else if (open && e.key === 'Enter') {
      e.preventDefault()
      const doc = items[index < 0 ? 0 : index]
      if (doc) choose(doc)
    }
  }
  return <div className="re-field">
    <label htmlFor={id}>{t(label)}</label>
    <div className="re-picker" ref={box}>
      <Icon name={selected ? 'file' : 'search'} />
      <input type="text" id={id} value={input} placeholder={t('fileHint')} autoComplete="off" ref={ref}
        maxLength={1000} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-invalid={error}
        aria-controls={id + 'list'} aria-activedescendant={open && items[index] ? id + index : undefined}
        onKeyDown={drive} onFocus={e => { if (selected) e.target.select(); show() }} onClick={show}
        onBlur={() => setOpen(false)}
        onChange={e => { reset(); setInput(e.target.value); set(undefined); setOpen(true) }} />
      {input && <button type="button" className="re-icon" aria-label={t('clear')}
        onMouseDown={e => e.preventDefault()} onClick={() => {
          reset(); setInput(''); set(undefined); setOpen(true); ref.current?.focus()
        }}><Icon name="close" size={14} /></button>}
    </div>
    {open && <div id={id + 'list'} ref={popup} className="re-popup re-options" role="listbox"
      aria-label={t(label)} aria-busy={loading} onMouseDown={e => e.preventDefault()}
      onScroll={e => {
        const el = e.currentTarget
        if (more && !loading && el.scrollHeight - el.clientHeight - el.scrollTop < 35) {
          setLoading(true)
          setPage(p => p + 1)
        }
      }}>
      {items.map((doc, i) => <div role="option" id={id + i} key={doc.id} aria-selected={index === i}
        data-re-cut="" data-re-tip={doc.name} onMouseMove={() => setIndex(i)} onClick={() => choose(doc)}>
        <Icon name="file" /><span>{doc.name}</span>
      </div>)}
      {loading && <div className="re-bones" aria-label={t('loading')} />}
      {!loading && !items.length && <div className="re-info">{t(failed ? 'docError' : 'noDocument')}</div>}
    </div>}
    {error && <span role="alert" className="re-danger">{t('invalidDocument')}</span>}
  </div>
}

export interface Props {
  batch: Generation
  t: Translate; dialog: DialogState; libraries: Library[]; counts: Record<string, number>; config: Config
  close(): void; success(kind: DialogState['kind'], id?: string): void; notify(key: Key): void
}
export function Dialog(props: Props) {
  if (props.dialog.kind === 'run') return <Launch {...props} source={props.dialog.source} />
  return props.dialog.kind === 'generate' ? <Generate {...props} /> : <Edit {...props} dialog={props.dialog} />
}

function Edit({ t, dialog, libraries, close, success, notify }: Props & {
  dialog: Exclude<DialogState, { kind: 'generate' | 'run' }>
}) {
  const row = dialog.kind === 'save' ? dialog.row : undefined
  const [libraryId, setLibrary] = useState(row?.libraryId ?? libraries[0]?.id)
  const [query, setQuery] = useState(row?.query ?? '')
  const [doc, setDoc] = useState<Named | undefined>(row?.document ? { id: row.documentId, name: row.document } : undefined)
  const [expected, setExpected] = useState(row?.expected ?? '')
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState(false)
  const { id, form, pending, trap } = useDialog(close, busy)
  const { kind } = dialog
  const title: Key = kind === 'save' ? row ? 'editQ' : 'newQ'
    : kind === 'remove' ? 'removeQ' : kind === 'cancel' ? 'stopTask' : 'removeTask'
  const confirm: Key = kind === 'cancel' ? 'stop' : kind === 'removeRun' ? 'remove' : kind
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const body: Body = { action: kind }
    if (kind === 'save') {
      setChecked(true)
      if (!query.trim() || !doc || !expected.trim()) {
        requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
        return
      }
      Object.assign(body, { query, libraryId, documentId: doc.id, expected, id: row?.id, revision: row?.revision })
    } else if (dialog.kind === 'remove') Object.assign(body, { id: dialog.row.id, revision: dialog.row.revision })
    else Object.assign(body, { runId: dialog.task.id })
    const ctl = new AbortController()
    pending.current = ctl
    setBusy(true)
    try {
      const result = await request<{ id?: string }>(body, ctl.signal)
      if (!ctl.signal.aborted) success(kind, result.id)
    } catch (error) {
      const fallback = kind === 'save' ? row ? 'saveFailed' : 'addFailed'
        : kind === 'cancel' ? 'stopFailed' : 'deleteFailed'
      if (!ctl.signal.aborted) notify(error instanceof Fault && error.key !== 'unavailable' ? error.key : fallback)
    } finally { if (!ctl.signal.aborted) setBusy(false) }
  }
  return <div className="re-shade" onMouseDown={e => { if (e.target === e.currentTarget && !busy) close() }}>
    <form role="dialog" aria-modal="true" aria-labelledby={id} className="re-dialog" ref={form}
      onSubmit={submit} onKeyDown={trap} aria-busy={busy}>
      <header><h2 id={id}>{t(title)}</h2>
        <button type="button" aria-label={t('close')} className="re-icon" disabled={busy} onClick={close}><Icon name="close" /></button>
      </header>
      {kind === 'save' ? <>
        <label className="re-field">{t('query')}
          <input value={query} maxLength={1000} aria-invalid={checked && !query.trim()}
            onChange={e => setQuery(e.target.value)} />
          {checked && !query.trim() && <span className="re-danger" role="alert">{t('invalidQuery')}</span>}
        </label>
        <div className="re-field">{t('library')}
          <Select label={t('library')} options={libraries} value={libraryId}
            onChange={id => { setLibrary(id); setDoc(undefined); setChecked(false) }} />
        </div>
        <DocumentPicker key={libraryId} t={t} libraryId={libraryId} selected={doc} set={setDoc}
          error={checked && !doc} notify={notify} />
        <label className="re-field">{t('expected')}
          <textarea value={expected} maxLength={16000} rows={5} placeholder={t('expectedHint')}
            aria-invalid={checked && !expected.trim()} onChange={e => setExpected(e.target.value)} />
          {checked && !expected.trim() && <span className="re-danger" role="alert">{t('invalidExpected')}</span>}
        </label>
      </> : <>
        {dialog.kind === 'remove' && <p className="re-confirm">{dialog.row.query}</p>}
        <p>{t(kind === 'remove' ? 'removeHint' : kind === 'removeRun' ? 'removeTaskHint' : 'stopHint')}</p>
      </>}
      <div className="re-buttons">
        <button type="button" data-cancel="" disabled={busy} onClick={close}>{t('cancel')}</button>
        <button type="submit" className={confirm === 'remove' ? 're-remove' : 're-primary'} disabled={busy}>
          {t(confirm)}
        </button>
      </div>
    </form>
  </div>
}


interface Route { provider: string; model: string; name: string }

function Generate({ t, libraries, close, success, notify, batch }: Props) {
  const { job, lastInput } = batch
  const ready = job?.status === 'ready'
  const [libraryId, setLibrary] = useState(lastInput?.libraryId ?? libraries[0]?.id)
  const [doc, setDoc] = useState<Named | undefined>(lastInput?.document)
  const [count, setCount] = useState(String(job?.count ?? lastInput?.count ?? 5))
  const [prompt, setPrompt] = useState(lastInput?.prompt ?? '')
  const [chosenIndex, chooseModel] = useState<number>()
  const { data, error } = useQuery<{ models: Route[]; defaultPrompt: string }>({ action: 'models' })
  const modelIndex = chosenIndex ?? Math.max(0, data?.models.findIndex(m =>
    m.provider === lastInput?.provider && m.model === lastInput.model) ?? 0)
  const route = data?.models[modelIndex]
  const [preview, show] = useState<Preview>()
  const [busy, setBusy] = useState(false)
  const [selected, select] = useState<boolean[]>([])
  const [checked, setChecked] = useState(false)
  const [reviewError, setReviewError] = useState<Key>()
  const saving = busy || batch.busy
  const { id, form, pending, trap } = useDialog(close, saving)
  useEffect(() => {
    if (!ready) return
    const ctl = new AbortController()
    request<Preview>({ action: 'reviewGeneration', jobId: job.id }, ctl.signal).then(result => {
      if (ctl.signal.aborted) return
      setDoc(result.document)
      setLibrary(result.libraryId)
      select(result.items.map(() => true))
      show(result)
    }).catch(error => {
      if (ctl.signal.aborted) return
      const key = error instanceof Fault ? error.key : 'unavailable'
      setReviewError(key)
      notify('previewFailed')
      if (key === 'batchExpired') batch.sync()
    })
    return () => ctl.abort()
  }, [ready, job?.id, notify])
  const valid = Number.isInteger(+count) && +count >= 1 && +count <= 30
  const chosen = preview?.items.filter((_, i) => selected[i]) ?? []
  useEffect(() => {
    form.current?.querySelector<HTMLElement>(preview ? 'input[type=checkbox]' : 'button[role=combobox]')?.focus()
  }, [!!preview])
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (saving || (ready ? !preview : !route) || job?.status === 'running') return
    setChecked(true)
    if (!doc || !valid || (preview && (!chosen.length || chosen.some(q => !q.query.trim())))) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    if (!preview) {
      if (!route) return
      void batch.start({ libraryId, document: doc, count: +count, prompt: prompt.trim() || undefined, provider: route.provider, model: route.model })
      close()
      return
    }
    if (!ready) return
    const ctl = new AbortController()
    pending.current = ctl
    setBusy(true)
    try {
      await request({ action: 'saveGenerated', jobId: job.id, libraryId, documentId: doc.id,
        items: chosen.map(({ query, chunkId }) => ({ query, chunkId })) }, ctl.signal)
      if (!ctl.signal.aborted) success('generate')
    } catch (err) {
      if (!ctl.signal.aborted) notify(err instanceof Fault && err.key !== 'unavailable' ? err.key : 'addFailed')
    } finally { if (!ctl.signal.aborted) setBusy(false) }
  }
  return <div className="re-shade" onMouseDown={e => { if (e.target === e.currentTarget && !busy) close() }}>
    <form role="dialog" aria-modal="true" aria-labelledby={id} className={'re-dialog' + (preview ? ' re-review' : '')}
      ref={form} onSubmit={submit} onKeyDown={trap} aria-busy={busy}>
      <header><h2 id={id}>{t(ready ? 'review' : 'batchTitle')}</h2>
        <button type="button" aria-label={t('close')} className="re-icon" disabled={saving} onClick={close}><Icon name="close" /></button>
      </header>
      {ready && !preview ? reviewError ? <p className="re-danger">{t(reviewError)}</p>
        : <div className="re-bones" aria-label={t('loading')} /> : preview ? <>
        <div className="re-source"><Icon name="file" /><span data-re-cut="" data-re-tip={doc?.name}>{doc?.name}</span></div>
        <div className="re-selection">
          <label><input type="checkbox" checked={chosen.length === preview.items.length}
            ref={el => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < preview.items.length }}
            disabled={busy} onChange={e => select(selected.map(() => e.target.checked))} />{t('pickAll')}</label>
          <small role="status">{t('batchSummary', { made: preview.items.length, count: +count, used: preview.used, total: preview.total })}</small>
        </div>
        <div className="re-drafts">
          {preview.items.map((item, i) => <div key={i}>
            <input type="checkbox" aria-label={t('includeQuestion', { count: i + 1 })}
              checked={selected[i]} disabled={busy} onChange={e => select(selected.map((v, j) => i === j ? e.target.checked : v))} />
            <div>
              <input aria-label={t('editGenerated', { count: i + 1 })} value={item.query} data-re-cut="" data-re-tip={item.query}
                disabled={busy || !selected[i]} maxLength={1000} aria-invalid={checked && selected[i] && !item.query.trim()}
                onChange={e => show({ ...preview, items: preview.items.map((q, j) => i === j ? { ...q, query: e.target.value } : q) })} />
              <details><summary>{t('chunk', { count: Number(item.chunkId.split('/')[1]) + 1 })}</summary>
                <p>{item.expected}</p></details>
            </div>
          </div>)}
        </div>
      </> : <>
        <fieldset className="re-settings" disabled={busy}>
          <div className="re-field">{t('library')}
            <Select label={t('library')} options={libraries} value={libraryId}
              onChange={id => { setLibrary(id); setDoc(undefined); setChecked(false) }} />
          </div>
          <DocumentPicker key={libraryId} t={t} label="sourceFile" libraryId={libraryId} selected={doc}
            set={setDoc} error={checked && !doc} notify={notify} />
          <div className="re-field">{t('model')}
            {route ? <Select label={t('model')} value={modelIndex} onChange={chooseModel}
              options={data!.models.map(({ name }, id) => ({ id, name }))} />
              : data || error ? <span className="re-danger" role="alert">{t(error ?? 'noModel')}</span>
              : <div className="re-bones" aria-label={t('loading')} />}
          </div>
          <label className="re-field">{t('amount')}
            <input value={count} type="number" min={1} max={30} step={1} required placeholder={t('amountHint')}
              aria-invalid={checked && !valid} onChange={e => setCount(e.target.value)} />
          </label>
          <div className="re-field re-prompt">
            <label htmlFor={id + '-prompt'}>{t('prompt')}{!prompt && data?.defaultPrompt &&
              <small><kbd>Tab</kbd> {t('fillPrompt')}</small>}</label>
            <textarea id={id + '-prompt'} rows={6} aria-label={t('prompt')} value={prompt} maxLength={4000} placeholder={data?.defaultPrompt}
              onChange={e => setPrompt(e.target.value)} onKeyDown={e => {
                if (e.key !== 'Tab' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing ||
                  e.repeat || prompt || !data?.defaultPrompt) return
                e.preventDefault()
                e.stopPropagation()
                const input = e.currentTarget, text = data.defaultPrompt
                setPrompt(text)
                requestAnimationFrame(() => input.setSelectionRange(text.length, text.length))
              }} />
          </div>
        </fieldset>
        <p className="re-note" role="status">{job?.status === 'failed' ? t(job.error) : t('batchHint')}</p>
      </>}
      <div className="re-buttons">
        {ready && <button type="button" disabled={saving} onClick={async () => {
          if (await batch.discard()) { show(undefined); setChecked(false); setReviewError(undefined) }
        }}>{t('discardBatch')}</button>}
        <button type="button" data-cancel="" disabled={saving} onClick={close}>{t(ready ? 'close' : 'cancel')}</button>
        <button type="submit" className="re-primary" disabled={saving || (ready ? !chosen.length : !route) || job?.status === 'running'}>
          {ready ? t('addCount', { count: chosen.length }) : t('generate')}
        </button>
      </div>
    </form>
  </div>
}
