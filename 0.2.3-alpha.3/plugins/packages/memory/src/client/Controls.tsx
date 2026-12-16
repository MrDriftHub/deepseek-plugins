import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Select } from './Select'

export async function api<T = unknown>(body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/plugins/memory/v1/center', {
    method: 'POST',
    credentials: 'same-origin',
    signal,
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const data = await response.json().catch(() => undefined)
    throw new Error(
      data?.message ??
        (response.status === 403 ? '访问权限已变更，请重新打开页面。' : '记忆服务暂不可用，请稍后重试。'),
    )
  }
  return response.json()
}
export function Icon({
  name,
}: {
  name: 'right' | 'search' | 'pin' | 'lock' | 'refresh' | 'close' | 'plus' | 'back'
}) {
  const d = {
    right: 'm9 5 7 7-7 7',
    back: 'm15 5-7 7 7 7',
    close: 'm5 5 14 14M5 19 19 5',
    plus: 'M12 4v16M4 12h16',
    search: 'M17 17l4 4M3 10.5a7.5 7.5 0 1 0 15 0 7.5 7.5 0 1 0-15 0',
    pin: 'M5 3h14m-2 0v7l3 4v1H4v-1l3-4V3m5 12v7',
    lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3',
    refresh: 'M20 5v6h-6M4 19v-6h6M4 9a8 8 0 0 1 15-1l1 3M4 13l1 3a8 8 0 0 0 15-1',
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d[name]} />
    </svg>
  )
}
export function Pick({
  label,
  values,
  value,
  change,
}: {
  label: string
  values: readonly (string | readonly [string, string])[]
  value: string
  change(v: string): void
}) {
  return (
    <div className="picker">
      <Select
        label={label}
        value={value}
        options={values.map((x) => (typeof x === 'string' ? { id: x, text: x } : { id: x[0], text: x[1] }))}
        change={change}
      />
    </div>
  )
}
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="opt">
      <span>{label}</span>
      <div className="controls">{children}</div>
    </div>
  )
}
export function Toggle({ label, on, change }: { label: string; on: boolean; change(value: boolean): void }) {
  return (
    <Row label={label}>
      <button
        type="button"
        className="sw"
        role="switch"
        aria-label={label}
        aria-checked={on}
        onClick={() => change(!on)}
      >
        <i />
      </button>
    </Row>
  )
}
export function Group({ title, caption, children }: { title: string; caption?: string; children: ReactNode }) {
  return (
    <section className="formgroup">
      <div className="formhead">
        <h2>{title}</h2>
        <small>{caption}</small>
      </div>
      {children}
    </section>
  )
}
export function Tabs({
  values,
  value,
  change,
}: {
  values: readonly string[]
  value: string
  change(v: string): void
}) {
  return (
    <div className="subnav">
      {values.map((tab) => (
        <button key={tab} aria-pressed={value === tab} onClick={() => change(tab)}>
          {tab}
        </button>
      ))}
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
  actions,
  confirm,
  error,
}: {
  title: string
  close(): void
  children: ReactNode
  actions?: ReactNode
  confirm?: boolean
  error?: string
}) {
  const id = useId(),
    root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const old = document.activeElement as HTMLElement | null
    const input =
      root.current?.querySelector<HTMLElement>('textarea') ?? root.current?.querySelector<HTMLElement>('button')
    input?.focus({ preventScroll: true })
    return () => old?.focus({ preventScroll: true })
  }, [])
  return createPortal(
    <div className="ymc">
      <div
        className="overlay"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) close()
        }}
      >
        <div
          className={'dialog ymc-dialog' + (confirm ? ' confirm' : '')}
          ref={root}
          role="dialog"
          aria-modal="true"
          aria-labelledby={id}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            e.stopPropagation()
            if (e.key === 'Escape') {
              e.preventDefault()
              close()
            }
            if (e.key === 'Tab') {
              const nodes = root.current!.querySelectorAll<HTMLElement>(
                'button:enabled,input:enabled,textarea:enabled',
              )
              if (e.target === nodes[e.shiftKey ? 0 : nodes.length - 1]) {
                e.preventDefault()
                nodes[e.shiftKey ? nodes.length - 1 : 0]?.focus()
              }
            }
          }}
        >
          <div className="line dialog-head">
            <h2 id={id}>{title}</h2>
            <button className="ico" aria-label="关闭" onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          <div className="dialog-body">{children}</div>
          {error && (
            <div role="alert" className="alert">
              {error}
            </div>
          )}
          {actions && <div className="acts">{actions}</div>}
        </div>
      </div>
    </div>,
    document.body,
  )
}
export const date = (time: number) =>
  new Date(time).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>
