import { useEffect, useState, type FormEvent } from 'react'
import { Fault, request, useQuery, type Library, type Named } from '../../shared/api'
import { Icon, Select } from '../../shared/Controls'
import type { Key } from '../../shared/locales'
import { useDialog, type DialogProps } from '../../shared/useDialog'
import { DocumentPicker } from './DocumentPicker'
import type { Generation, Preview } from './useGeneration'

interface Route { provider: string; model: string; name: string }

export function Generate({ libraries, batch, ...props }: DialogProps & { libraries: Library[]; batch: Generation }) {
  const { t, close, notify } = props
  const { job, lastInput } = batch
  const ready = job?.status === 'ready'
  const [libraryId, setLibrary] = useState(lastInput?.libraryId ?? libraries[0]?.id)
  const [doc, setDoc] = useState<Named | undefined>(lastInput?.document)
  const [count, setCount] = useState(String(job?.count ?? lastInput?.count ?? 5))
  const [prompt, setPrompt] = useState(lastInput?.prompt ?? '')
  const [chosenIndex, chooseModel] = useState<number>()
  const { data, error } = useQuery<{ models: Route[]; defaultPrompt: string }>(ready ? null : { action: 'models' })
  const modelIndex = chosenIndex ?? Math.max(0, data?.models.findIndex(m =>
    m.provider === lastInput?.provider && m.model === lastInput.model) ?? 0)
  const route = data?.models[modelIndex]
  const [preview, show] = useState<Preview>()
  const [selected, select] = useState<boolean[]>([])
  const [checked, setChecked] = useState(false)
  const [reviewError, setReviewError] = useState<Key>()
  const { id, form, busy, send, trap } = useDialog(props, batch.busy)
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
  function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || (ready ? !preview : !route) || job?.status === 'running') return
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
    void send({ action: 'saveGenerated', jobId: job.id, libraryId, documentId: doc.id,
      items: chosen.map(({ query, chunkId }) => ({ query, chunkId })) }, 'addFailed')
  }
  return <div className="re-shade" onMouseDown={e => { if (e.target === e.currentTarget && !busy) close() }}>
    <form role="dialog" aria-modal="true" aria-labelledby={id} className={'re-dialog' + (ready ? ' re-review' : '')}
      ref={form} onSubmit={submit} onKeyDown={trap} aria-busy={busy}>
      <header><h2 id={id}>{t(ready ? 'review' : 'batchTitle')}</h2>
        <button type="button" aria-label={t('close')} className="re-icon" disabled={busy} onClick={close}><Icon name="close" /></button>
      </header>
      {ready && !preview ? reviewError ? <p className="re-danger">{t(reviewError)}</p>
        : <>
          <div className="re-source"><span className="re-bones" /></div>
          <div className="re-selection"><span className="re-bones" /></div>
          <div className="re-drafts" aria-busy="true" aria-label={t('loading')}>
            {Array.from({ length: job.made }, (_, i) => <div key={i}><span className="re-bones" /></div>)}
          </div>
        </> : preview ? <>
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
        {ready && <button type="button" disabled={busy} onClick={async () => {
          if (await batch.discard()) { show(undefined); setChecked(false); setReviewError(undefined) }
        }}>{t('discardBatch')}</button>}
        <button type="button" data-cancel="" disabled={busy} onClick={close}>{t(ready ? 'close' : 'cancel')}</button>
        <button type="submit" className="re-primary" disabled={busy || (ready ? !chosen.length : !route) || job?.status === 'running'}>
          {ready ? t('addCount', { count: chosen.length }) : t('generate')}
        </button>
      </div>
    </form>
  </div>
}
