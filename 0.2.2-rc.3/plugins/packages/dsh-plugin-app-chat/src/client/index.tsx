import type * as React from 'react'
import { ConversationViews } from './navigation/ConversationViews'
import { NewChatAction } from './navigation/NewChatAction'
import { heroSlots, home, type NativeHome } from './navigation/OrdinaryHome'
import { newSessionShortcut, type Shortcuts } from './navigation/shortcut'
import { readStatus, reusable, type SessionList, type WorkspaceList } from './sessions'
import { ordinaryMenu, type CommandUI, type Triggers } from './ordinaryMenu'

type Dispose = () => void
interface Source<T> { getSnapshot(): T; subscribe(callback: () => void): Dispose }

interface Client {
  effect(setup: () => Dispose): void
  slots: {
    inject(name: string, setup: () => Dispose): Dispose
    register(options: { name: 'conversation.session.header.views.actions'; id: string; order: number }, component: typeof ConversationViews): Dispose
    register(options: { name: string; id: string; order: number }, component: React.ComponentType<React.PropsWithChildren<{ wide: boolean }>>): Dispose
    register(options: { name: 'main.conversation'; priority: number; children: typeof heroSlots }, component: React.ComponentType<NativeHome>): Dispose
    register(options: { name: 'conversation.input.permission'; priority: number }, component: () => null): Dispose
  }
  remoteAccess: {
    whenAccess(action: string, setup: () => Dispose): Dispose
  }
  layout: {
    panelInfo: Source<{ activePanelId: string | null }>
    beginNavigation(): AbortSignal
  }
  sessions: {
    list: Source<SessionList>
    binding(id: string): { ctx: object } | undefined
    create(request: { sessionId?: string }): Promise<string>
    refreshProjections(id: string): Promise<void>
  }
  inputTriggers: Triggers
  commandUi: CommandUI
  conversation: { input: { for(scope: object): { notify(level: 'info', text: string): void } } }
  workspaces: { list: Source<WorkspaceList> }
  uiWorkspace: { readonly homeReady?: Promise<void>; openSession(id: string): void }
  shortcuts: Shortcuts
  locale: {
    bind(namespace: string): (key: string) => string
    resolveText(text: { zh: string; en: string }): string
  }
}

export const inject = ['slots', 'layout', 'sessions', 'workspaces', 'uiWorkspace', 'remoteAccess', 'shortcuts', 'locale', 'conversation', 'inputTriggers', 'commandUi']

function activate(ctx: Client) {
  const lifetime = new AbortController()
  const sessions = ctx.sessions.list
  const workspaces = ctx.workspaces.list
  let account: string | undefined
  let known = new Set<string>()
  const { homeReady } = ctx.uiWorkspace
  let restoring = homeReady !== undefined
  let intent: { automatic: boolean; onOpened?: () => void } | undefined = restoring ? { automatic: true } : undefined
  let pending: AbortSignal | undefined
  let revision = 0
  let loadingAccount = true
  let syncBlank = () => {}
  let syncControls = () => {}
  const listeners = new Set<() => void>()
  const subscribe = (fn: () => void) => {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }
  const syncHome = () => {
    syncBlank()
    syncControls()
    listeners.forEach(fn => fn())
  }
  const ready = () => account !== undefined && sessions.getSnapshot().phase === 'ready'
    && workspaces.getSnapshot().phase === 'ready' && !lifetime.signal.aborted
  // On a chat home even an early New Chat belongs to the ungrouped scope.
  // Letting it reach startSession(undefined) would select the most recent project.
  const handlesNew = () => ready() || (homeReady !== undefined && (loadingAccount || account !== undefined))
  const cancelStartup = () => {
    if (!pending || intent?.automatic) intent = undefined
  }
  const reconcile = () => {
    if (!intent || restoring || !ready()) return
    const list = sessions.getSnapshot()
    if (intent.automatic && (window.location.pathname !== '/' || window.location.hash || window.location.search
      || ctx.layout.panelInfo.getSnapshot().activePanelId !== null
      || Object.values(list.byId).some(row => row.retainedBy.mainView))) {
      intent = undefined
      return
    }
    if (pending) return
    const sessionId = reusable(known, list, workspaces.getSnapshot())
    const owner = account
    const signal = ctx.layout.beginNavigation()
    pending = signal
    void ctx.sessions.create(sessionId ? { sessionId } : {}).then(id => {
      if (lifetime.signal.aborted || pending !== signal || account !== owner) return
      known.add(id)
      // Match native Workspace navigation when the Host declined a stale blank.
      if (sessionId !== undefined && sessionId !== id) {
        void ctx.sessions.refreshProjections(sessionId).catch(() => {
          if (!lifetime.signal.aborted) console.warn('Could not refresh the previous chat session')
        })
      }
      if (!signal.aborted && intent) {
        const { onOpened } = intent
        intent = undefined
        ctx.uiWorkspace.openSession(id)
        onOpened?.()
      }
      syncHome()
    }).catch(() => {
      if (!lifetime.signal.aborted && !signal.aborted) console.warn('Could not open a native chat session')
    }).finally(() => {
      if (pending === signal) {
        pending = undefined
        intent = undefined
      }
    })
  }
  const open = (onOpened?: () => void) => {
    // Only a new action may replace a superseded navigation, never a list update.
    if (pending?.aborted) pending = undefined
    intent = { automatic: false, onOpened }
    reconcile()
  }
  const refresh = () => {
    const request = ++revision
    const before = new Set(known)
    void readStatus(lifetime.signal).then(state => {
      if (lifetime.signal.aborted || request !== revision) return
      loadingAccount = false
      if (!state || (account !== undefined && account !== state.accountKey)) {
        pending = undefined
        intent = undefined
      }
      // A capability read may have begun before a create's response arrived.
      const created = state && account === state.accountKey ? [...known].filter(id => !before.has(id)) : []
      account = state?.accountKey
      known = new Set([...(state?.sessionIds ?? []), ...created])
      if (!state?.autoOpen && intent?.automatic) intent = undefined
      reconcile()
      syncHome()
    })
  }
  void homeReady?.then(() => {
    restoring = false
    reconcile()
  })
  window.addEventListener('pointerdown', cancelStartup, true)
  window.addEventListener('keydown', cancelStartup, true)
  window.addEventListener('focus', refresh)
  const subscriptions = [
    sessions.subscribe(() => { reconcile(); syncHome() }),
    workspaces.subscribe(() => { reconcile(); syncHome() }),
    ctx.slots.inject('main.conversation', () => {
      let release: Dispose | undefined
      const component = home(ctx)
      syncBlank = () => {
        const snapshot = sessions.getSnapshot()
        const selected = Object.values(snapshot.byId).find(row => row.retainedBy.mainView)
        const active = ready() && !!selected && selected.id === reusable(known, snapshot, workspaces.getSnapshot())
        if (active && !release) {
          release = ctx.slots.register({ name: 'main.conversation', priority: -10, children: heroSlots }, component)
        } else if (!active && release) {
          release()
          release = undefined
        }
      }
      syncBlank()
      return () => { syncBlank = () => {}; release?.() }
    }),
    // Project permission presets cannot expand an ordinary session's file
    // boundary. Remove that control while the main view is an ordinary chat.
    ctx.slots.inject('conversation.input.permission', () => {
      let release: Dispose | undefined
      let scope: object | undefined
      let closeMenuFilter: Dispose | undefined
      syncControls = () => {
        const selected = Object.values(sessions.getSnapshot().byId).find(row => row.retainedBy.mainView)
        const ordinary = ready() && !!selected && known.has(selected.id)
          && !workspaces.getSnapshot().items.some(row => row.sessionIds.includes(selected.id))
        const nextScope = ordinary ? ctx.sessions.binding(selected.id)?.ctx : undefined
        if (scope !== nextScope) {
          closeMenuFilter?.()
          scope = nextScope
          closeMenuFilter = nextScope ? ordinaryMenu(
            ctx.inputTriggers.sessionOf(nextScope), ctx.commandUi.popupFor(nextScope),
            () => ctx.conversation.input.for(nextScope).notify('info', ctx.locale.resolveText({
              zh: '该指令仅适用于工作区对话。', en: 'This command requires a workspace chat.',
            })),
          ) : undefined
        }
        if (ordinary && !release) {
          release = ctx.slots.register({ name: 'conversation.input.permission', priority: -10 }, () => null)
        } else if (!ordinary && release) {
          release()
          release = undefined
        }
      }
      syncControls()
      return () => { syncControls = () => {}; closeMenuFilter?.(); release?.() }
    }),
    ctx.shortcuts.observeFixedInput(input => {
      if (handlesNew() && input.type === 'keydown' && newSessionShortcut(ctx, input)) {
        input.consume()
        open()
      }
    }),
    ctx.slots.inject('sidebar.session.action', () => ctx.slots.register(
      { name: 'sidebar.session.action', id: 'ui-chat', order: 1000 },
      ({ children, wide }) => <NewChatAction
        wide={wide} ready={handlesNew} subscribe={subscribe} open={open}
        workspaceLabel={ctx.locale.bind('workspace')('section.workspaces')}
        brandLabel={ctx.locale.bind('sidebar')('session.new.label')}
        ungroupedLabel={ctx.locale.bind('workspace')('group.ungrouped')}
        groupLabel={ctx.locale.resolveText({ zh: '聊天', en: 'Chats' })}
        label={ctx.locale.resolveText({ zh: '新建对话', en: 'New chat' })}
        hint={ctx.locale.resolveText({ zh: '新建对话（无工作区）', en: 'New chat without a workspace' })}
      >{children}</NewChatAction>,
    )),
  ]
  refresh()
  return () => {
    lifetime.abort()
    window.removeEventListener('pointerdown', cancelStartup, true)
    window.removeEventListener('keydown', cancelStartup, true)
    window.removeEventListener('focus', refresh)
    subscriptions.reverse().forEach(dispose => dispose())
  }
}

export function apply(ctx: Client) {
  ctx.slots.inject('conversation.session.header.views.actions', () => ctx.slots.register({
    name: 'conversation.session.header.views.actions', id: 'chat-views', order: 0,
  }, ConversationViews))
  ctx.effect(() => ctx.remoteAccess.whenAccess('session/create', () => activate(ctx)))
}
