import type { Context } from '@deepseek-ai/cordis'
import type { ConversationController } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { Page, Launcher } from './Page'
import { Service } from './api'
import { bindComposer } from './phrases.ts'
import zhLocale from '../../locale/zh.json'
import enLocale from '../../locale/en.json'
import css from './style.css?inline'
import dashboard from './dashboard.css?inline'
import tokens from './tokens.css?inline'
const NS = 'ui-request-diagnostics'
const zh = {title:zhLocale.meta.title}, en = {title:enLocale.meta.title}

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
    style.textContent = css + dashboard + tokens
    document.head.appendChild(style)
    return () => style.remove()
  }, 'ui-request-diagnostics: theme')
  ctx.effect(() => {
    let revision: number | undefined
    let release: (() => void)[] = []
    function update() {
      const snapshot = auth.getSnapshot()
      const user = snapshot?.state
      const permitted = snapshot?.ready && snapshot.scope === 'session' && user?.enabled &&
        user.approval === 'approved' && user.capabilities.includes('system.self.access')
      const key = permitted ? snapshot.revision : undefined
      if (key === revision) return
      for (const stop of release.reverse()) stop()
      release = []
      revision = key
      if (key === undefined) return
      const service = new Service()
      release.push(service.start())
      release.push(bindComposer(ctx.get('conversation') as ConversationController,()=>service.forSubmission(),service.submissions))
      release.push(ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main', key: id, locale: NS, inject: () => ({ revision: key, service }),
      }, Page)))
      release.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id, order: 18, locale: NS, label: () => t('title'),
      }, Launcher)))
    }
    const stop = auth.subscribe(update)
    update()
    return () => {
      stop()
      for (const dispose of release.reverse()) dispose()
    }
  }, 'ui-request-diagnostics: account-scoped sidebar entry and main panel')
}
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { [NS]: 'title' }
}
