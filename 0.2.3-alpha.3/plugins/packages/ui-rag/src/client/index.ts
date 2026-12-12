import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { Api } from './api'
import { Page } from './Page'
import { extensionPages, ragSlots } from './extensions'
import { Settings } from './Settings'
import { Icon } from './components'
import css from './style.css?inline'
import { registerFiles } from './session/Files'
import filesCss from './session/files.css?inline'

interface Auth {
  getSnapshot():
    | {
        ready: boolean
        scope: string
        revision: number
        state: { role: string; enabled: boolean; approval: string; capabilities: string[] }
      }
    | undefined
  subscribe(fn: () => void): () => void
}
export const inject = ['slots']
export function apply(ctx: Context) {
  const id = 'ui-rag' as MainPanelId
  ctx.effect(() => {
    const el = document.createElement('style')
    el.textContent = css + '\n' + filesCss
    document.head.appendChild(el)
    return () => el.remove()
  }, 'ui-rag: theme')
  ctx.inject(['authorizationState'], (active) => {
    const auth = active.get('authorizationState') as Auth
    let release: (() => void) | undefined,
      previous = ''
    function update() {
      const current = auth.getSnapshot(),
        state = current?.state
      const member = !!(
        current?.ready &&
        current.scope === 'session' &&
        state?.enabled &&
        state.approval === 'approved' &&
        state.capabilities.includes('system.self.access')
      )
      const admin =
        member &&
        state?.role === 'admin' &&
        state.capabilities.includes('platform.settings.read') &&
        state.capabilities.includes('platform.settings.write')
      const key = member ? String(admin) + '/' + current?.revision : ''
      if (key === previous) return
      release?.()
      release = undefined
      previous = key
      if (!member) return
      const controller = new AbortController(),
        api = new Api(controller.signal),
        pages = extensionPages(active)
      const stops = [
        registerFiles(active, api),
        active.slots.inject('main', () =>
          active.slots.register({ name: 'main', key: id, children: ragSlots, inject: () => ({ api, pages }) }, Page),
        ),
        active.slots.inject('sidebar.panellist', () =>
          active.slots.register({ name: 'sidebar.panellist', id, order: 15, label: () => '知识库' }, Icon),
        ),
      ]
      if (admin)
        stops.push(
          active.slots.inject('settings.section', () =>
            active.slots.register(
              { name: 'settings.section', id: 'rag', order: 28, label: () => 'RAG', inject: () => ({ api }) },
              Settings,
            ),
          ),
          active.slots.inject('settings.section.icon', () =>
            active.slots.register({ name: 'settings.section.icon', id: 'rag' }, Icon),
          ),
        )
      release = () => {
        controller.abort()
        for (const stop of stops.reverse()) stop()
      }
    }
    active.effect(() => {
      const stop = auth.subscribe(update)
      update()
      return () => {
        stop()
        release?.()
      }
    }, 'ui-rag: account pages')
  })
}
