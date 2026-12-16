import * as React from 'react'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { NewChatAction } from './NewChatAction'
import { ChatIcon, ChatSettings } from './ChatSettings'
import { ordinaryMenu, type CommandUI, type Triggers } from './ordinaryMenu'

type Dispose = () => void
interface Source<T> { getSnapshot(): T; subscribe(callback: () => void): Dispose }

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'ordinary-chat.hero.frame': SlotMap['conversation.hero.frame']
    'ordinary-chat.hero.brand.mark': SlotMap['conversation.hero.brand.mark']
  }
}

const heroSlots = {
  'ordinary-chat.hero.frame': { kind: 'hoc', scope: 'root' },
  'ordinary-chat.hero.brand.mark': { kind: 'single', scope: 'root' },
} as const

type NativeHome = PropsRenderSlots<keyof typeof heroSlots> & {
  openWorkspace(id: string, adopt: (id: string) => void): Promise<void>
  renderFactorySlot(name: 'conversation.content', props: object): React.ReactNode
}
interface Session {
  id: string
  blank: boolean
  origin?: string
  running: boolean
  retainedBy: { mainView?: number }
}
interface SessionList { phase: string; ids: string[]; byId: Record<string, Session> }
interface WorkspaceList {
  phase: string
  items: { sessionIds: string[] }[]
  archivedSessionIds: string[]
}
interface Status { accountKey: string; autoOpen: boolean; sessionIds: string[]; managePrompts?: boolean }
type Modifier = 'control' | 'shift' | 'alt' | 'meta'
interface Command {
  id: string
  label: string
  binding: { code: string; secondCode?: string; modifiers: Modifier[] } | null
  issue: unknown
  conflicts: string[]
}
type Input = { type: 'reset' } | {
  type: 'keydown'
  gesture: Record<Modifier, boolean> & {
    code: string; secondCode?: string; repeat: boolean; composing: boolean; defaultPrevented: boolean
  }
  context: { modal: string | null; region: string }
  consume(): void
}

interface Client {
  slots: {
    inject(name: string, setup: () => Dispose): Dispose
    register(options: { name: 'settings.section'; id: string; order: number; label: () => string }, component: typeof ChatSettings): Dispose
    register(options: { name: 'settings.section.icon'; id: string }, component: typeof ChatIcon): Dispose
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
  }
  inputTriggers: Triggers
  commandUi: CommandUI
  conversation: { input: { for(scope: object): { notify(level: 'info', text: string): void } } }
  workspaces: { list: Source<WorkspaceList> }
  uiWorkspace: { openSession(id: string): void }
  shortcuts: {
    runtime: string
    catalog: Source<Command[]>
    observeFixedInput(listener: (input: Input) => void): Dispose
  }
  locale: {
    bind(namespace: string): (key: string) => string
    resolveText(text: { zh: string; en: string }): string
  }
}

export const inject = ['slots', 'layout', 'sessions', 'workspaces', 'uiWorkspace', 'remoteAccess', 'shortcuts', 'locale', 'conversation', 'inputTriggers', 'commandUi']

async function readStatus(signal: AbortSignal): Promise<Status | undefined> {
  try {
    const response = await fetch('/plugins/ui-chat/v1/state', {
      signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    })
    if (response.status !== 200) return
    const state = await response.json()
    if (typeof state?.accountKey === 'string' && state.accountKey && typeof state.autoOpen === 'boolean'
      && Array.isArray(state.sessionIds) && state.sessionIds.every((id: unknown) => typeof id === 'string')) return state
  } catch { /* During login or a missing Host service, preserve native navigation. */ }
}

function reusable(known: Set<string>, sessions: SessionList, workspaces: WorkspaceList) {
  const occupied = new Set(workspaces.items.flatMap(row => row.sessionIds))
  const eligible = (id: string) => {
    const row = sessions.byId[id]
    return known.has(id) && row?.blank && !row.running && !row.origin
      && !occupied.has(id) && !workspaces.archivedSessionIds.includes(id)
  }
  return sessions.ids.find(id => sessions.byId[id]?.retainedBy.mainView && eligible(id))
    ?? sessions.ids.find(eligible)
}

function newSessionShortcut(ctx: Client, input: Input): boolean {
  if (ctx.shortcuts.runtime !== 'web' || input.type !== 'keydown' || input.context.modal !== null
    || input.context.region === 'terminal') return false
  const g = input.gesture
  if (g.composing || g.defaultPrevented || g.repeat || g.secondCode) return false
  const labels = [ctx.locale.bind('sidebar')('session.new.label'), ctx.locale.bind('workspace')('actions.newSession')]
  const matches = ctx.shortcuts.catalog.getSnapshot().filter(row => labels.includes(row.label))
  if (matches.length !== 1) return false
  const { binding, issue, conflicts } = matches[0]
  if (!binding || binding.secondCode || issue || conflicts.length || binding.code !== g.code) return false
  return (['control', 'shift', 'alt', 'meta'] as const).every(key => g[key] === binding.modifiers.includes(key))
}

// The resident composer accepts input directly when Hero workspace gating is off.
function home(ctx: Client) {
  return function OrdinaryHome({ openWorkspace, renderFactorySlot, renderSlot }: NativeHome) {
    const t = ctx.locale.bind('conversation')
    // This shell owns the blank home. The inner content only supplies the unlocked composer.
    const children = <>
      <div className="ui-chat-heading">
        {renderSlot('ordinary-chat.hero.brand.mark', { size: 32 })}
        <strong>{t('hero.headline')}</strong>
        <span className="ui-chat-preview">{t('hero.preview')}</span>
      </div>
      <div className="ui-chat-composition">
        {renderFactorySlot('conversation.content', {
          variant: 'main', phase: 'hero', hero: false, onWorkspaceSelected: openWorkspace,
        })}
      </div>
    </>
    return <div className="ui-chat-landing">
      <style>{landingStyle}</style>
      {renderSlot('ordinary-chat.hero.frame', { hero: true }, { children })}
    </div>
  }
}

const landingStyle = `
.ui-chat-landing { position:relative; isolation:isolate; box-sizing: border-box; width:100%; height:100%; min-height:0; display:flex;
  flex-direction:column; justify-content:center; padding-top:max(22px,var(--dsh-frame-top-clearance,0px)); }
.ui-chat-heading { display:flex; align-items:flex-start; justify-content:center; gap:8px; margin:0 12px 22px;
  line-height:32px; font-size:25px; letter-spacing:.04em; text-align:center }
.ui-chat-heading strong { font-weight:600 }
.ui-chat-preview { white-space:nowrap; border-radius:12px; font-size:12px; font-weight:500; line-height:21px;
  padding:0 8px; letter-spacing:normal; color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,Highlight);
  background:var(--dsw-alias-bg-secondary,rgba(90,134,240,.14)) }
.ui-chat-composition { align-self:center; flex:0 1 auto; min-height:110px; display:flex; flex-direction:column;
  width:calc(100% + clamp(0px,100% - 772px,56px)) }
/* The empty view has no transcript. Let the native composer popovers extend past its short scroll area. */
.ui-chat-composition [data-conversation-scroll] { overflow:visible }
@media(max-width:767px) {
  .ui-chat-heading { font-size:21px; line-height:29px; margin-bottom:14px }
  .ui-chat-composition { width:100% }
}
@media(max-height:430px) { .ui-chat-heading { display:none } .ui-chat-landing { justify-content:flex-start } }
`

function activate(ctx: Client) {
  const lifetime = new AbortController()
  const sessions = ctx.sessions.list
  const workspaces = ctx.workspaces.list
  let account: string | undefined
  let settings: Dispose | undefined
  let known = new Set<string>()
  let pending: { signal: AbortSignal; explicit: boolean } | undefined
  let startup = true
  let revision = 0
  let startupWait: ReturnType<typeof setTimeout> | undefined
  let startupSelection: string | undefined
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
  const endStartup = () => {
    startup = false
    clearTimeout(startupWait)
    window.removeEventListener('pointerdown', endStartup, true)
    window.removeEventListener('keydown', endStartup, true)
  }
  const open = (automatic = false, fresh = false, onOpened?: () => void) => {
    if (!automatic) endStartup()
    if (!ready()) return
    if (pending && !pending.signal.aborted) {
      if (!automatic) pending.explicit = true
      return
    }
    const sessionId = !fresh && reusable(known, sessions.getSnapshot(), workspaces.getSnapshot())
    if (sessionId) {
      endStartup()
      // A named create can mint a different Session. Reopen the verified blank just
      // like a native sidebar selection, so model changes and drafts stay attached.
      ctx.uiWorkspace.openSession(sessionId)
      onOpened?.()
      return
    }
    const owner = account
    const signal = ctx.layout.beginNavigation()
    const request = pending = { signal, explicit: !automatic }
    void ctx.sessions.create({}).then(id => {
      if (lifetime.signal.aborted || account !== owner) return
      known.add(id)
      if (!signal.aborted && (request.explicit || startup)) {
        ctx.uiWorkspace.openSession(id)
        onOpened?.()
      }
      syncHome()
    }).catch(() => {
      if (!lifetime.signal.aborted && !signal.aborted) console.warn('Could not open a native chat session')
    }).finally(() => {
      if (automatic) endStartup()
      if (pending === request) pending = undefined
    })
  }
  const openFromSidebar = (fresh: boolean, onOpened?: () => void) => open(false, fresh, onOpened)
  const considerStartup = (stable = false) => {
    if (!startup) return
    if (!ready()) {
      clearTimeout(startupWait)
      startupWait = undefined
      return
    }
    if (window.location.pathname !== '/' || window.location.hash || window.location.search
      || ctx.layout.panelInfo.getSnapshot().activePanelId !== null) return endStartup()
    const list = sessions.getSnapshot()
    const selected = Object.values(list.byId).find(row => row.retainedBy.mainView)
    if (selected && (!selected.blank || known.has(selected.id))) return endStartup()
    if (pending) {
      if (selected?.id !== startupSelection) endStartup()
      return
    }
    // Main-view references can change several times while the native boot
    // navigation restores its previous Session, even with two ready catalogs.
    if (startupSelection !== selected?.id || !stable) {
      if (startupWait !== undefined && startupSelection === selected?.id) return
      clearTimeout(startupWait)
      startupSelection = selected?.id
      startupWait = setTimeout(() => {
        startupWait = undefined
        considerStartup(true)
      }, 500)
      return
    }
    open(true)
  }
  const refresh = () => {
    const request = ++revision
    const before = new Set(known)
    void readStatus(lifetime.signal).then(state => {
      if (lifetime.signal.aborted || request !== revision) return
      // A capability read may have begun before a create's response arrived.
      const created = state && account === state.accountKey ? [...known].filter(id => !before.has(id)) : []
      if (settings && (!state?.managePrompts || account !== state.accountKey)) {
        settings()
        settings = undefined
      }
      account = state?.accountKey
      if (state?.managePrompts && !settings) {
        const section = ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'chat', order: 5, label: () => 'Chat' }, ChatSettings,
        ))
        const icon = ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
          { name: 'settings.section.icon', id: 'chat' }, ChatIcon,
        ))
        settings = () => { icon(); section() }
      }
      known = new Set([...(state?.sessionIds ?? []), ...created])
      if (state && !state.autoOpen) endStartup()
      considerStartup()
      syncHome()
    })
  }
  window.addEventListener('pointerdown', endStartup, true)
  window.addEventListener('keydown', endStartup, true)
  window.addEventListener('focus', refresh)
  const subscriptions = [
    sessions.subscribe(() => { considerStartup(); syncHome() }),
    workspaces.subscribe(() => { considerStartup(); syncHome() }),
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
      if (ready() && input.type === 'keydown' && newSessionShortcut(ctx, input)) {
        input.consume()
        open()
      }
    }),
    ctx.slots.inject('sidebar.session.action', () => ctx.slots.register(
      { name: 'sidebar.session.action', id: 'ui-chat', order: 1000 },
      ({ children, wide }) => <NewChatAction
        wide={wide} ready={ready} subscribe={subscribe} open={openFromSidebar}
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
    settings?.()
    endStartup()
    window.removeEventListener('focus', refresh)
    subscriptions.reverse().forEach(dispose => dispose())
  }
}

export function apply(ctx: Client) {
  ctx.remoteAccess.whenAccess('session/create', () => activate(ctx))
}
