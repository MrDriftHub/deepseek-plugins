import type { Context } from '@deepseek-ai/cordis'
import type { ConversationController } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { Page, Launcher } from './Page'
import { monitoringAccess } from '../permissions.js'
import { Service } from './transport/api'
import { bindComposer } from './composer/phrases.ts'
import zhLocale from '../../locale/zh.json'
import enLocale from '../../locale/en.json'
import css from './style.css?inline'
import dashboard from './dashboard/dashboard.css?inline'
import timeline from '../trajectory/timeline.css?inline'
import trajectory from '../trajectory/style.css?inline'
import audit from '../audit/client/style.css?inline'
import exceptions from '../exceptions/client/style.css?inline'
import tokens from './tokens/tokens.css?inline'
const NS = 'ui-request-diagnostics'
const zh = {title:zhLocale.meta.title}, en = {title:enLocale.meta.title}

interface AccessState {
  can(key:string):boolean
  subscribe(update:()=>void):()=>void
}

interface Authorization {
  getSnapshot(): {
    ready: boolean; scope: string; revision: number
    state: { enabled: boolean; approval: string; capabilities: string[] }
  } | undefined
  subscribe(update: () => void): () => void
}

export const inject = ['slots', 'locale', 'layout', 'authorizationState', 'conversation']
export function apply(ctx: Context) {
  const auth = ctx.get('authorizationState') as Authorization
  const id = NS as MainPanelId
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-request-diagnostics: locale')
  const t = ctx.locale.bind(NS)
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = css + dashboard + tokens + audit + exceptions + trajectory + timeline
    document.head.appendChild(style)
    return () => style.remove()
  }, 'ui-request-diagnostics: theme')
  // Account lifecycle owns collection. Hiding the panel or unloading access
  // must not stop reporting or remove the pre-submit substitutions.
  let service: Service | undefined
  let revision: number | undefined
  let refreshPanel = () => {}
  ctx.effect(() => {
    const release: (() => void)[] = []
    function update() {
      const snapshot = auth.getSnapshot()
      const user = snapshot?.state
      const permitted = snapshot?.ready && snapshot.scope === 'session' && user?.enabled &&
        user.approval === 'approved' && user.capabilities.includes('system.self.access')
      const key = permitted ? snapshot.revision : undefined
      if (key === revision) return
      for (const dispose of release.splice(0).reverse()) dispose()
      revision = key
      service = undefined
      if (key !== undefined) {
        const collector = new Service()
        release.push(collector.start())
        release.push(bindComposer(ctx.get('conversation') as ConversationController,()=>collector.forSubmission(),collector.submissions))
        service = collector
      }
      refreshPanel()
    }
    const stop = auth.subscribe(update)
    update()
    return () => {
      stop()
      for (const dispose of release.reverse()) dispose()
    }
  }, 'ui-request-diagnostics: account collector')
  ctx.inject(['access.state'], active => {
    const state = active.get('access.state') as AccessState
    active.effect(() => {
      let mounted: string | undefined
      const release: (() => void)[] = []
      function update() {
        const access = monitoringAccess(key => state.can(key))
        const collector = service
        const key = collector && access.visible ? JSON.stringify([revision, access]) : undefined
        if (key === mounted) return
        for (const dispose of release.splice(0).reverse()) dispose()
        if (!key && mounted && ctx.layout?.panelInfo.getSnapshot().activePanelId === id) ctx.layout.selectPanel(null)
        mounted = key
        if (!key || !collector) return
        release.push(active.slots.inject('main', () => active.slots.register({
          name: 'main', key: id, locale: NS, inject: () => ({ revision: key, service:collector, access }),
        }, Page)))
        release.push(active.slots.inject('sidebar.panellist', () => active.slots.register({
          name: 'sidebar.panellist', id, order: 18, locale: NS, label: () => t('title'),
        }, Launcher)))
      }
      refreshPanel = update
      const stop = state.subscribe(update)
      update()
      return () => {
        stop()
        refreshPanel = () => {}
        for (const dispose of release.reverse()) dispose()
      }
    }, 'ui-request-diagnostics: sidebar entry and main panel')
  })
}
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { [NS]: 'title' }
}
