// Public, session-scoped input trigger interface. The composer owns rendering,
// keyboard navigation and dispatch for both the + button and typed commands.
interface Menu {
  open: boolean
  hit: { trigger: string } | null
  groups: readonly {
    source: string
    status: 'pending' | 'ready'
    items: readonly { name: string }[]
  }[]
  highlight: { source: string; index: number } | null
}
export interface Triggers {
  sessionOf(ctx: object): {
    menu: {
      getSnapshot(): Menu
      subscribe(fn: () => void): () => void
      set(value: Menu): void
    }
    dismiss(): void
  }
}

export interface CommandUI {
  popupFor(ctx: object): {
    state: {
      getSnapshot(): { open: boolean; command: string | null }
      subscribe(fn: () => void): () => void
    }
    dismiss(opts: { focusComposer: boolean }): void
  }
}

const projectCommands = new Set(['goal', 'plan', 'permission', 'timeline'])

export function ordinaryMenu(
  controller: ReturnType<Triggers['sessionOf']>, popup: ReturnType<CommandUI['popupFor']>, notify: () => void,
) {
  const { menu } = controller
  const filter = () => {
    const current = menu.getSnapshot()
    if (!current.open || current.hit?.trigger !== '/') return
    const group = current.groups.find(row => row.source === 'command' && row.status === 'ready')
    if (!group || !group.items.some(item => projectCommands.has(item.name))) return
    const items = group.items.filter(item => !projectCommands.has(item.name))
    const groups = current.groups.map(row => row === group ? { ...row, items } : row)
    if (!groups.some(row => row.status === 'pending' || row.items.length)) {
      controller.dismiss()
      return
    }
    let highlight = current.highlight
    if (highlight?.source === group.source) {
      const index = items.indexOf(group.items[highlight.index])
      const next = items.length ? group : groups.find(row => row.items.length)
      highlight = next ? { source: next.source, index: Math.max(0, index) } : null
    }
    menu.set({ ...current, groups, highlight })
  }
  // A typed /permission can open the client-side picker without choosing a
  // menu item. Dismiss only this session's popup, preserving the draft.
  const checkPopup = () => {
    const { open, command } = popup.state.getSnapshot()
    if (open && command && projectCommands.has(command)) {
      popup.dismiss({ focusComposer: true })
      notify()
    }
  }
  const unsubscribe = menu.subscribe(filter)
  const unsubscribePopup = popup.state.subscribe(checkPopup)
  filter()
  checkPopup()
  return () => { unsubscribePopup(); unsubscribe() }
}
