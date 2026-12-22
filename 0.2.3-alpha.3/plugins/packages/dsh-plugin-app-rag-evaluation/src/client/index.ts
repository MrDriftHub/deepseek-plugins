import type { Context } from '@deepseek-ai/cordis'
import { observeSettings } from './settings-slot'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { evaluationAccess } from '../permissions.js'
import { Page, Launcher } from './app/Page'
import { NS, zh, en } from './shared/locales'
import base from './app/style.css?inline'
import metrics from './shared/metrics.css?inline'
import board from './features/dashboard/board.css?inline'
import dataset from './features/dataset/dialogs.css?inline'
import tasks from './features/tasks/launch.css?inline'
import monitor from './features/monitor/monitor.css?inline'
import report from './features/report/report.css?inline'

interface AccessState {
  can(key: string): boolean
  subscribe(update: () => void): () => void
}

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
    style.textContent = [base, metrics, board, dataset, tasks, report, monitor].join('\n')
    document.head.appendChild(style)
    return () => style.remove()
  }, 'ui-rag-eval: theme')
  ctx.inject(['access.state'], active => {
    const state = active.get('access.state') as AccessState
    const settings = observeSettings(active)
    active.effect(() => {
      let revision: string | undefined
      const release: (() => void)[] = []
      function update() {
        const snapshot = auth.getSnapshot()
        const user = snapshot?.state
        const access = evaluationAccess(key => state.can(key))
        const permitted = snapshot?.ready && snapshot.scope === 'session' && user?.enabled &&
          user.approval === 'approved' && user.capabilities.includes('system.self.access') &&
          (access.visible || (access.settings && settings.current() !== undefined))
        const key = permitted ? JSON.stringify([snapshot.revision, access]) : undefined
        if (key === revision) return
        for (const dispose of release.splice(0).reverse()) dispose()
        revision = key
        if (!key) return
        release.push(active.slots.inject('main', () => active.slots.register({
          name: 'main', key: id, locale: NS,
          inject: () => ({ revision: key, access, settings }),
        }, Page)))
        release.push(active.slots.inject('sidebar.panellist', () => active.slots.register({
          name: 'sidebar.panellist', id, order: 16, locale: NS, label: () => t('title'),
        }, Launcher)))
      }
      const stopAuth = auth.subscribe(update)
      const stopAccess = state.subscribe(update)
      const stopSettings = settings.subscribe(update)
      update()
      return () => {
        stopSettings()
        stopAccess()
        stopAuth()
        for (const dispose of release.reverse()) dispose()
      }
    }, 'ui-rag-eval: account-scoped sidebar entry and main panel')
  })
}
