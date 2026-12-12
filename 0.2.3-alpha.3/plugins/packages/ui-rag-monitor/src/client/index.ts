import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { Monitor, Open, type Action, type Origin } from './Monitor'
import { NS, en, zh } from './locales'
import css from './style.css?inline'

// Only the v1 slot contract crosses the bundle boundary.
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'rag.home.actions': { kind: 'list', scope: 'root', owner: Action }
    'rag.library.actions': { kind: 'list', scope: 'root', owner: Action & Required<Pick<Origin, 'library'>> }
    'rag.page': { kind: 'keyed', scope: 'root', owner: Origin }
  }
}

interface Authorization {
  getSnapshot(): {
    ready: boolean
    scope: string
    revision: number
    state: { enabled: boolean, approval: string, role: string, capabilities: string[] }
  } | undefined
  subscribe(update: () => void): () => void
}

export const inject = ['slots', 'locale', 'authorizationState']
export function apply(ctx: Context) {
  const auth = ctx.get('authorizationState') as Authorization
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'ui-rag-monitor: dictionaries')
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.appendChild(style)
    return () => style.remove()
  }, 'ui-rag-monitor: theme')
  ctx.effect(() => {
    let previous = ''
    let release: (() => void)[] = []
    function update() {
      const snapshot = auth.getSnapshot()
      const user = snapshot?.state
      const allowed = snapshot?.ready && snapshot.scope === 'session' && user?.enabled &&
        user.approval === 'approved' && user.capabilities.includes('system.self.access')
      const admin = user?.role === 'admin' && user.capabilities.includes('platform.settings.read')
      const key = allowed ? String(snapshot.revision) + '/' + admin : ''
      if (previous === key) return
      previous = key
      for (const stop of release.reverse()) stop()
      release = []
      if (!allowed) return
      const options = { id: NS, order: 20, locale: NS, inject: () => ({ admin }) } as const
      release.push(
        ctx.slots.inject('rag.page', () => ctx.slots.register(
          { name: 'rag.page', key: NS, locale: NS, inject: () => ({ admin }) }, Monitor)),
        ctx.slots.inject('rag.library.actions', () => ctx.slots.register(
          { name: 'rag.library.actions', ...options }, Open)),
      )
      if (admin) release.push(ctx.slots.inject('rag.home.actions', () => ctx.slots.register(
        { name: 'rag.home.actions', ...options }, Open)))
    }
    const stop = auth.subscribe(update)
    update()
    return () => {
      stop()
      for (const remove of release.reverse()) remove()
    }
  }, 'ui-rag-monitor: authorized pages')
}
