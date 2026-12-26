import { useState, type FormEvent } from 'react'
import type { Library, Named, Question } from '../../shared/api'
import { Icon, Select } from '../../shared/Controls'
import { useDialog, type DialogProps } from '../../shared/useDialog'
import { DocumentPicker } from './DocumentPicker'

export function Edit({ row, libraries, ...props }: DialogProps & { row?: Question; libraries: Library[] }) {
  const { t, close, notify } = props
  const [libraryId, setLibrary] = useState(row?.libraryId ?? libraries[0]?.id)
  const [query, setQuery] = useState(row?.query ?? '')
  const [doc, setDoc] = useState<Named | undefined>(row?.document ? { id: row.documentId, name: row.document } : undefined)
  const [expected, setExpected] = useState(row?.expected ?? '')
  const [checked, setChecked] = useState(false)
  const { id, form, busy, send, trap } = useDialog(props)
  function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setChecked(true)
    if (!query.trim() || !doc || !expected.trim()) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    void send({ action: 'save', query, libraryId, documentId: doc.id, expected, id: row?.id, revision: row?.revision },
      row ? 'saveFailed' : 'addFailed')
  }
  return <div className="re-shade" onMouseDown={e => { if (e.target === e.currentTarget && !busy) close() }}>
    <form role="dialog" aria-modal="true" aria-labelledby={id} className="re-dialog" ref={form}
      onSubmit={submit} onKeyDown={trap} aria-busy={busy}>
      <header><h2 id={id}>{t(row ? 'editQ' : 'newQ')}</h2>
        <button type="button" aria-label={t('close')} className="re-icon" disabled={busy} onClick={close}><Icon name="close" /></button>
      </header>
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
      <div className="re-buttons">
        <button type="button" data-cancel="" disabled={busy} onClick={close}>{t('cancel')}</button>
        <button type="submit" className="re-primary" disabled={busy}>{t('save')}</button>
      </div>
    </form>
  </div>
}
