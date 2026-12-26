import { searchPattern } from '../../server/preview/reader/search.js'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Toast, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

export function Icon({
  kind = 'book',
  size = 18,
}: {
  kind?: 'book' | 'file' | 'search' | 'plus' | 'back' | 'layers'
  size?: number
}) {
  const paths = {
    book: 'M12 5.5C8.8 3.7 5.4 3.5 2.5 4.3v14.3c3.3-.8 6.5-.5 9.5 1.4 3-1.9 6.2-2.2 9.5-1.4V4.3c-2.9-.8-6.3-.6-9.5 1.2Zm0 0V20',
    file: 'M5 2.5h8.5L19 8v13.5H5z M13 3v6h6 M8 12.5h8 M8 16h6',
    search: 'M15.3 15.3 21 21 M17.2 10a7.2 7.2 0 1 1-14.4 0 7.2 7.2 0 1 1 14.4 0',
    plus: 'M12 4v16 M4 12h16',
    back: 'm14.5 5-7 7 7 7',
    layers: 'm12 2 9 5-9 5-9-5z M3 12l9 5 9-5 M3 17l9 5 9-5',
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[kind]} />
    </svg>
  )
}
export function useNotice(inDialog = false) {
  const sequence = useRef(0)
  const [notice, set] = useState<{ id: number; text: string; ok: boolean }>()
  const notify = useCallback((text: string, ok = true) => set({ id: ++sequence.current, text, ok }), [])
  // A native modal sits above the body portal used by the shell Toast.
  useEffect(() => {
    if (!inDialog || !notice) return
    const id = setTimeout(() => set(undefined), 4500)
    return () => clearTimeout(id)
  }, [inDialog, notice])
  const toast = notice && (inDialog
    ? <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? undefined : 'uir-error'}>{notice.text}</p>
    : <Toast key={notice.id} text={notice.text} tone={notice.ok ? 'success' : undefined}
        icon={<IconWarningOutlineRegular />} holdMs={3500} onDone={() => set(undefined)} />)
  return { notify, toast }
}
export function Modal({ title, detail, className = '', close, children }: {
  title: string; detail?: string; className?: string; close: () => void; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={'uir-dialog ' + className}
      onKeyDown={(e) => {
        // Let the native dialog handle cancellation and focus traversal before
        // the outer Settings dialog's document-level keyboard handler.
        if (e.key === 'Escape' || e.key === 'Tab') e.stopPropagation()
      }}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <header>
        <h2>{title}{detail && <small>{detail}</small>}</h2>
        <button type="button" className="uir-icon" aria-label="关闭" onClick={close}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  )
}
export interface MenuItem {
  label: string
  run: () => void
  danger?: boolean
}
export function Menu({ label, actions }: { label: string; actions: MenuItem[] }) {
  const ref = useRef<HTMLDetailsElement>(null)
  return (
    <details
      ref={ref}
      className="uir-menu"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.open = false
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && ref.current) {
          ref.current.open = false
          ref.current.querySelector('summary')?.focus()
        }
      }}
    >
      <summary aria-label={label} title={label}>
        •••
      </summary>
      <div>
        {actions.map(({ label, run, danger }) => (
          <button
            key={label}
            type="button"
            data-danger={danger || undefined}
            onClick={() => {
              if (ref.current) ref.current.open = false
              run()
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </details>
  )
}
export function Name({ value }: { value: string }) {
  const dot = value.lastIndexOf('.')
  return (
    <span className="uir-name" title={value}>
      <span>{dot > 0 ? value.slice(0, dot) : value}</span>
      {dot > 0 && <span>{value.slice(dot)}</span>}
    </span>
  )
}
export function Highlight({ text, query }: { text: string; query: string }) {
  const pattern = searchPattern(query)
  const pieces = pattern ? text.split(pattern) : [text]
  return <>{pieces.map((s, i) => (i % 2 ? <mark key={i}>{s}</mark> : s))}</>
}
