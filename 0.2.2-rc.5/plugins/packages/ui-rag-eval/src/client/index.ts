import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { Page, Launcher } from './Page'
import { NS, zh, en } from './locales'
import css from './style.css?inline'
import board from './board.css?inline'

interface Authorization {
  getSnapshot(): {
    ready: boolean; scope: string; revision: number
    state: { enabled: boolean; approval: string; capabilities: string[] }
  } | undefined
  subscribe(update: () => void): () => void
}

export const inject = ['slots', 'locale', 'layout', 'authorizationState']
export function apply(ctx: Context) {
  const auth = ctx.get('authorizationState') as Authorization
  const id = NS as MainPanelId
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-rag-eval: locale')
  const t = ctx.locale.bind(NS)
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = css + '\n' + board
    document.head.appendChild(style)
    return () => style.remove()
  }, 'ui-rag-eval: theme')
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
      release.push(ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main', key: id, locale: NS, inject: () => ({ revision: key }),
      }, Page)))
      release.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id, order: 16, locale: NS, label: () => t('title'),
      }, Launcher)))
    }
    const stop = auth.subscribe(update)
    update()
    return () => {
      stop()
      for (const dispose of release.reverse()) dispose()
    }
  }, 'ui-rag-eval: account-scoped sidebar entry and main panel')
}
