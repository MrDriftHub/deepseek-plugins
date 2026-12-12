import * as React from 'react'
import { createPortal } from 'react-dom'

type Props = React.PropsWithChildren<{
  wide: boolean
  ready(): boolean
  subscribe(listener: () => void): () => void
  open(fresh: boolean): void
  folderLabel: string
  label: string
  hint: string
}>

// The workspace browser publishes the header as an integration marker. Its
// action strip has no button slot in this release. Only mount our own element
// there, leaving the workspace browser and the folder action in place.
function useToolbar(wide: boolean, label: string) {
  const anchor = React.useRef<HTMLSpanElement>(null)
  const [target, setTarget] = React.useState<HTMLElement>()
  React.useLayoutEffect(() => {
    const sidebar = anchor.current?.closest('[data-slot="sidebar"]')
    if (!wide || !sidebar) {
      setTarget(undefined)
      return
    }
    let mounted: HTMLElement | undefined
    const update = () => {
      const header = sidebar.querySelector<HTMLElement>('[data-sidebar-workspace-header]')
      const folder = Array.from(header?.querySelectorAll('button[aria-label]') ?? [])
        .find(button => button.getAttribute('aria-label') === label)
      // The inner folder strip has a fixed two-icon width. Append to the
      // public header instead so its flex layout allocates a fourth cell.
      mounted = folder && header ? header : undefined
      setTarget(mounted)
    }
    update()
    const observer = new window.MutationObserver(records => {
      if (!mounted || !sidebar.contains(mounted) || records.some(record => mounted?.contains(record.target))) update()
    })
    observer.observe(sidebar, { subtree: true, childList: true, attributeFilter: ['aria-label'] })
    return () => observer.disconnect()
  }, [wide, label])
  return { anchor, target }
}

const css = `
.ui-chat-new {
  display:inline-flex; align-items:center; justify-content:center; flex:none;
  width:28px; height:28px; margin:0; margin-inline:-4px 4px; padding:0; border:0; border-radius:8px;
  background:transparent; color:var(--dsw-alias-label-secondary,inherit); cursor:pointer; appearance:none;
}
.ui-chat-new:hover, .ui-chat-new:focus-visible { background:rgba(130,130,130,.12) }
.ui-chat-new:focus-visible { outline:2px solid currentColor; outline-offset:1px }
.ui-chat-new:active { background:rgba(130,130,130,.21) }
`

export function NewChatAction({ children, wide, ready, subscribe, open, folderLabel, label, hint }: Props) {
  const enabled = React.useSyncExternalStore(subscribe, ready)
  const { anchor, target } = useToolbar(wide && enabled, folderLabel)
  return <>
    <span hidden ref={anchor} />
    {wide && target && enabled ? createPortal(
      <>
        <style>{css}</style>
        <button type="button" className="ui-chat-new" aria-label={label} title={hint} onClick={event => {
          event.stopPropagation()
          open(true)
        }}>
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"
            strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4.2 1.8h7.6a2.6 2.6 0 0 1 2.6 2.6v5.2a2.6 2.6 0 0 1-2.6 2.6H7l-3.7 2.2v-2.36a2.6 2.6 0 0 1-1.7-2.44V4.4a2.6 2.6 0 0 1 2.6-2.6Z"/>
            <path d="M8 4.8v4.4M5.8 7h4.4"/>
          </svg>
        </button>
      </>, target,
    ) : <div style={{ display: 'contents' }} onClickCapture={event => {
      if (!ready() || event.defaultPrevented || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      open(false)
    }}>{children}</div>}
  </>
}
