/**
 * Independent trajectory page reusing the complete upstream ledger.
 */
import type { Context } from '@deepseek-ai/cordis'
import { createElement } from 'react'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the 'conversation.view' SlotMap row (declared by the slot's
// owning package) must be in the program for the register calls to type.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { createToolResultWatcher } from './watch-tool-result.ts'
import { createTrajectoryDurationStore } from './duration-store.ts'
import { createTrajectoryStringWrappingStore } from './string-wrapping-store.ts'
import { en, ja, es, fr, de, ru, pt, NS, zh } from './locales.ts'
import { registerTrajectoryAssistantDefinition } from './trajectory-assistant-definition.ts'
import { registerTrajectoryCompactionDefinitions } from './trajectory-compaction-definition.ts'
import { registerTrajectoryMessageDefinitions } from './trajectory-message-definitions.ts'
import { registerTrajectoryRequestHeaderDefinition } from './trajectory-request-header-definition.ts'
import {
  EMPTY_TRAJECTORY_SNAPSHOT, registerTrajectoryConversationView,
} from './trajectory-snapshot-builder.ts'
import type { TrajectorySnapshot } from './trajectory-contract.ts'
import { registerTrajectoryToolDefinition } from './trajectory-tool-definition.ts'
import { TrajectoryView, type TrajectoryViewInjected } from './TrajectoryView.tsx'
import { RecentSessionController } from './recent-session.ts'
import { TrajectoryPage, type TrajectoryPageInjected } from './TrajectoryPage.tsx'
import { PAGE_NS, pageEn, pageZh } from './page-locales.ts'
import { installInputModality } from '../vendor/ui-primitives/input-modality.ts'
import { MenuItemButton } from '../vendor/ui-primitives/Menu.tsx'

const PANEL_ID = 'trajectory' as MainPanelId

/** Original navigation glyph; the same branching motif appears in the package icon. */
function TrajectoryIcon({ size }: { size: number }) {
  return createElement('svg', {
    width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  }, createElement('path', { d: 'M4 3v14m0-10h5l4 7h3M4 14h4l5-7h3' }),
  ...[[4, 3], [16, 7], [16, 14]].map(([cx, cy]) =>
    createElement('circle', { key: `${cx},${cy}`, cx, cy, r: 1.6, fill: 'currentColor', stroke: 'none' })))
}

function TrajectoryMenuItem({ open, onDismiss, t }: PropsRuntime<'sidebar.panellist.actions'>
  & PropsLocale<typeof PAGE_NS> & { open(): void }) {
  return createElement(MenuItemButton, {
    icon: createElement(TrajectoryIcon, { size: 16 }),
    onSelect: () => { onDismiss(); open() },
    children: t('title'),
  })
}

export type { TrajectoryKey } from './locales.ts'
export type {
  TrajectoryContribution,
  TrajectoryConversationViewNode,
  TrajectoryRequestHeaderState,
  TrajectorySnapshot,
  UseTrajectory,
} from './trajectory-contract.ts'

/** Required services: the conversation slot, registries, ordinary Session paging, and the locale service. */
export const inject = [
  'slots', 'sessions', 'uiSession', 'uiConversation', 'locale', 'remote', 'remote.toolResults', 'remoteAccess', 'layout', 'uiWorkspace',
]

/**
 * Register one feature-gated page and sidebar entry without contributing a conversation tab.
 *
 * Subscribe to the native access snapshot so a revoked grant closes the page and
 * releases its Session reference and live streams.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const trajectorySources = new WeakMap<SessionBinding, ObservableSnapshot<TrajectorySnapshot>>()
  const trajectorySource = (binding: SessionBinding): ObservableSnapshot<TrajectorySnapshot> => {
    let source = trajectorySources.get(binding)
    if (source === undefined) {
      const target = ctx.uiConversation.binding(binding).target('trajectory')
      source = {
        getSnapshot: () => target.getSnapshot() ?? EMPTY_TRAJECTORY_SNAPSHOT,
        subscribe: listener => target.subscribe(listener),
      }
      trajectorySources.set(binding, source)
    }
    return source
  }
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-trajectory: dictionaries')
  ctx.effect(() => ctx.locale.register(PAGE_NS, { zh: pageZh, en: pageEn }), 'trajectory: page dictionaries')
  ctx.effect(() => installInputModality(), 'trajectory: private control input modality')
  const duration = createTrajectoryDurationStore()
  const stringWrapping = createTrajectoryStringWrappingStore()
  registerTrajectoryMessageDefinitions(ctx)
  registerTrajectoryRequestHeaderDefinition(ctx)
  registerTrajectoryAssistantDefinition(ctx)
  registerTrajectoryToolDefinition(ctx)
  registerTrajectoryCompactionDefinitions(ctx)
  registerTrajectoryConversationView(ctx)
  ctx.uiSession.provide({
    hooks: ['trajectory'],
    resolve: binding => ({ hooks: { trajectory: trajectorySource(binding) } }),
  })
  const recent = new RecentSessionController({
    sessions: ctx.sessions,
    panelInfo: ctx.layout.panelInfo,
    panelId: PANEL_ID,
    whenReadable: (id, allowed) => ctx.uiSession.whenAccess(id, 'session/events', () =>
      ctx.uiSession.whenAccess(id, 'session/follow', allowed)),
    report: error => { ctx.logger.warn('trajectory session unavailable: %s', error) },
  })
  ctx.effect(() => () => { recent.dispose() }, 'trajectory: local navigation and Session reference')

  const installSidebar = (): (() => void) => ctx.slots.inject('sidebar.panellist.actions', () => ctx.slots.register({
    name: 'sidebar.panellist.actions', id: PANEL_ID, order: 30, locale: PAGE_NS,
    inject: () => ({ open: () => ctx.layout.selectPanel(PANEL_ID) }),
  }, TrajectoryMenuItem))
  const installPage = (): (() => void) => ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PANEL_ID, locale: PAGE_NS,
    children: { 'workspace.trajectory.view': { kind: 'single', scope: 'session' } },
    inject: (): TrajectoryPageInjected => ({
      hooks: { target: recent.source },
      openConversation: id => {
        if (id === undefined) ctx.layout.selectPanel(null)
        else ctx.uiWorkspace.openSession(id)
      },
    }),
  }, TrajectoryPage))
  ctx.effect(() => ctx.remoteAccess.whenAccess('toolResults/availability', () => {
    const disposers: (() => void)[] = []
    try {
      disposers.push(installSidebar())
      disposers.push(installPage())
      recent.setEnabled(true)
    } catch (error) {
      for (const dispose of disposers.reverse()) dispose()
      throw error
    }
    return () => {
      try {
        recent.setEnabled(false)
      } finally {
        for (const dispose of disposers.reverse()) dispose()
      }
    }
  }), 'trajectory: feature-gated sidebar and page')

  ctx.slots.inject('workspace.trajectory.view', () => ctx.slots.register({
    name: 'workspace.trajectory.view',
    locale: NS,
    children: { 'conversation.trajectory.images': { kind: 'single', scope: 'session' } },
    inject: (sessionId: SessionId): TrajectoryViewInjected => {
      const session = ctx.sessions.binding(sessionId)?.session
      if (session === undefined) {
        throw new Error(`ui-trajectory: session "${sessionId}" is unavailable`)
      }
      const trajectory = ctx.uiConversation.binding(sessionId).target('trajectory')
      return {
        hooks: { duration },
        watchToolResult: createToolResultWatcher(ctx.remote, sessionId, (error) => {
          ctx.logger.warn('live tool result unavailable: %s', error)
        }),
        jsonStringWrapping: {
          getDefault: () => stringWrapping.getSnapshot(),
          setDefault: (value) => { stringWrapping.set(value) },
        },
        loadOlder: async () => {
          const before = trajectory.getSnapshot()
          await session.loadOlder()
          return trajectory.getSnapshot() !== before
        },
        loadImage: Object.assign(
          (attachment: ImageAttachmentRef) => ctx.uiConversation.imageUrl(sessionId, attachment),
          { peek: (attachment: ImageAttachmentRef) => ctx.uiConversation.peekImageUrl(sessionId, attachment) },
        ),
        setActualDuration: (value) => { duration.set(value) },
      }
    },
  }, TrajectoryView))
}
