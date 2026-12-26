import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { request, useDebounced, type Documents, type Named } from '../../shared/api'
import { Icon, revealOption, usePosition } from '../../shared/Controls'
import type { Key, Translate } from '../../shared/locales'

interface PickerProps {
  t: Translate; label?: Key; libraryId: string; selected?: Named; set(doc?: Named): void
  error: boolean; notify(key: Key): void
}
export function DocumentPicker({ t, label = 'document', libraryId, selected, set, error, notify }: PickerProps) {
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
  // A replacement page keeps the menu in place but cannot supply a selection.
  // Appending another page leaves the already fetched rows usable.
  const replacing = loading && page === 1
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
        if (page === 1 && popup.current) popup.current.scrollTop = 0
        setItems(old => merge(page === 1 ? [] : old))
        setMore(data.more)
        if (data.incomplete) notify('partialSearch')
      }).catch(() => {
        if (controller.signal.aborted) return
        if (page === 1) setItems([])
        setFailed(true)
        setMore(false)
        notify('docError')
      }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [libraryId, keyword, query, page, open, notify])
  useLayoutEffect(() => {
    revealOption(popup.current, '[aria-selected="true"]')
  }, [open, index])
  function reset() {
    setIndex(-1)
    if (!open) setItems([])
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
  function search(value: string) {
    if (!open || query !== value.trim()) reset()
    setInput(value)
    set(undefined)
    setOpen(true)
  }
  function choose(doc: Named) {
    if (replacing) return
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
      if (open && !replacing && items.length) {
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
        onChange={e => search(e.target.value)} />
      {input && <button type="button" className="re-icon" aria-label={t('clear')}
        onMouseDown={e => e.preventDefault()} onClick={() => {
          search(''); ref.current?.focus()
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
        aria-disabled={replacing} data-re-cut="" data-re-tip={replacing ? undefined : doc.name}
        onMouseMove={() => { if (!replacing) setIndex(i) }} onClick={() => choose(doc)}>
        <Icon name="file" /><span>{doc.name}</span>
      </div>)}
      {loading && !items.length && <div className="re-bones" aria-label={t('loading')} />}
      {!loading && !items.length && <div className="re-info">{t(failed ? 'docError' : 'noDocument')}</div>}
    </div>}
    {error && <span role="alert" className="re-danger">{t('invalidDocument')}</span>}
  </div>
}
