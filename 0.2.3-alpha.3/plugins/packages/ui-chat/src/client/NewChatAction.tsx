import * as React from 'react'
import { createPortal } from 'react-dom'
import { IconFolderOpenRegular, IconNewChatOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'

type Props = React.PropsWithChildren<{
  wide: boolean
  ready(): boolean
  subscribe(listener: () => void): () => void
  open(fresh: boolean, onOpened?: () => void): void
  workspaceLabel: string
  brandLabel: string
  groupLabel: string
  ungroupedLabel: string
  label: string
  hint: string
}>

const chatSection = '[role="treeitem"][data-row-key="workspace:"]'
function nativeGroup(area?: Element | null) {
  return (area?.querySelector('[role="tree"]') ?? area)?.querySelector<HTMLElement>(chatSection)
}

// The brand slots supply artwork only. The outer Web button owns activation.
// Scope this adapter to the same sidebar and lifetime as sidebar.session.action.
function useSidebar(wide: boolean, { workspaceLabel, brandLabel, ungroupedLabel, open, ready }: Props) {
  const anchor = React.useRef<HTMLSpanElement>(null)
  const [row, setRow] = React.useState<HTMLElement>()
  const [title, setTitle] = React.useState<HTMLElement>()
  const [empty, setEmpty] = React.useState<HTMLElement>()
  const [first, setFirst] = React.useState(false)
  const expandPending = React.useRef(false)
  const expand = React.useCallback((group: HTMLElement) => {
    expandPending.current = false
    if (group.getAttribute('aria-expanded') === 'false') group.click()
  }, [])
  const createChat = React.useCallback(() => {
    open(true, () => {
      const sidebar = anchor.current?.closest('[data-slot="sidebar"]')
      const group = nativeGroup(sidebar?.querySelector('[data-sidebar-list-area]'))
      if (group) expand(group)
      else expandPending.current = true
    })
  }, [open, expand])
  React.useLayoutEffect(() => {
    const sidebar = anchor.current?.closest<HTMLElement>('[data-slot="sidebar"]')
    if (!wide || !sidebar) {
      setRow(undefined)
      setTitle(undefined)
      setEmpty(undefined)
      return
    }
    const startChat = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || !ready()) return
      const button = event.target instanceof window.Element ? event.target.closest('button') : null
      if (!button || button.disabled || button.getAttribute('aria-label') !== brandLabel
        || !button.querySelector('[data-slot="sidebar.brand.name"],[data-slot="sidebar.brand.mark"]')) return
      event.preventDefault()
      event.stopPropagation()
      createChat()
    }
    sidebar.addEventListener('click', startChat, true)
    let original: HTMLElement | undefined
    const update = () => {
      const area = sidebar.querySelector<HTMLElement>('[data-sidebar-list-area]')
      const group = nativeGroup(area)
      const label = Array.from(group?.querySelectorAll<HTMLElement>('span') ?? [])
        .find(el => !el.childElementCount && el.textContent === ungroupedLabel)
      if (original !== label) {
        original?.removeAttribute('data-ui-chat-fallback')
        original = label
        original?.setAttribute('data-ui-chat-fallback', '')
        setTitle(label?.parentElement ?? undefined)
      }
      setRow(group ?? undefined)
      // The native tree omits the unassigned section after its last session
      // leaves. Supply just the heading there until the real section returns.
      const header = sidebar.querySelector('[data-sidebar-workspace-header]')
      const grouped = header?.querySelector('span')?.textContent === workspaceLabel
      const searching = header?.querySelector('button[aria-expanded="true"]')
      // Mount after the tree. Its first workspace can arrive after our first
      // render, and React appends that row after any existing tree children.
      if (!group && area && grouped && !searching) {
        const tree = area.querySelector('[role="tree"]')
        setEmpty(tree?.parentElement ?? area)
        setFirst(!tree?.querySelector('[role="treeitem"]'))
      } else setEmpty(undefined)
      if (group && expandPending.current) expand(group)
    }
    update()
    const observer = new window.MutationObserver(() => {
      if (original && sidebar.contains(original) && original.textContent === ungroupedLabel
        && original.closest(chatSection) && !original.closest('[aria-hidden="true"]') && !expandPending.current) return
      update()
    })
    observer.observe(sidebar, { subtree: true, childList: true, characterData: true, attributeFilter: ['aria-expanded', 'data-row-key'] })
    return () => {
      observer.disconnect()
      sidebar.removeEventListener('click', startChat, true)
      original?.removeAttribute('data-ui-chat-fallback')
      expandPending.current = false
    }
  }, [wide, workspaceLabel, brandLabel, ungroupedLabel, createChat, expand, ready])
  return { anchor, row, title, empty, first, createChat }
}

const css = `
[data-sidebar-list-area] [data-ui-chat-fallback] { display:none !important }
.ui-chat-empty {
  box-sizing:border-box; display:flex; align-items:center; height:32px; gap:6px;
  flex:none; margin-block:4px 16px; padding-inline:12px 11px; font-size:14px; color:inherit;
}
/* Match the native 4px group gap, including the tree's 16px bottom padding. */
[role="tree"] ~ .ui-chat-empty { margin-block-start:-12px }
[data-sidebar-list-area] .ui-chat-empty[data-first] { order:-1; margin-block:0 4px }
.ui-chat-empty > svg { flex:none; color:var(--dsw-alias-label-secondary,inherit) }
.ui-chat-new {
  display:inline-flex; align-items:center; justify-content:center; flex:none;
  width:28px; height:28px; margin:0; margin-inline:auto -7px; padding:0; border:0; border-radius:var(--dsw-radius-sm);
  background:transparent; color:var(--dsw-alias-label-secondary,inherit); cursor:pointer; appearance:none;
}
/* The button lives inside the unassigned group. Paint only the action, once. */
@media (hover: hover) {
  [data-sidebar-list-area] ${chatSection}:hover { background-color:transparent }
  .ui-chat-new:hover { background:var(--dsw-alias-interactive-bg-hover) }
}
.ui-chat-new:focus-visible {
  outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));
  outline-offset:-2px;
}
`

export function NewChatAction(props: Props) {
  const { children, wide, ready, subscribe, open, label, hint, groupLabel } = props
  const enabled = React.useSyncExternalStore(subscribe, ready)
  const { anchor, row, title, empty, first, createChat } = useSidebar(wide && enabled, props)
  const button = (
    <Tooltip label={hint} side="bottom" delayMs={500} portal>
      <button type="button" className="ui-chat-new" aria-label={label}
        onPointerDown={event => event.stopPropagation()}
        onKeyDown={event => event.stopPropagation()}
        onClickCapture={event => {
          event.stopPropagation()
          createChat()
        }}>
        <IconNewChatOutlineRegular size={16} />
      </button>
    </Tooltip>
  )
  return <>
    <span hidden ref={anchor} />
    {wide && enabled ? <>
      <style>{css}</style>
      {title && createPortal(<span data-ui-chat-group="ordinary" style={{ pointerEvents: 'none' }}>{groupLabel}</span>, title)}
      {row && createPortal(button, row)}
      {empty && createPortal(
        <div className="ui-chat-empty" data-first={first || undefined} role="group" aria-label={groupLabel}>
          <IconFolderOpenRegular size={16} />
          <span data-ui-chat-group="ordinary">{groupLabel}</span>
          {button}
        </div>, empty,
      )}
    </> : <div style={{ display: 'contents' }} onClickCapture={event => {
      if (!ready() || event.defaultPrevented || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      open(false)
    }}>{children}</div>}
  </>
}
