import type { Context } from '@deepseek-ai/cordis'
import type {} from './settings-slot'
import { createElement } from 'react'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { Api } from './transport/api'
import { Page } from './Page'
import { extensionPages, ragSlots } from './transport/extensions'
import { Settings } from './settings/Settings'
import { Icon } from './components/components'
import css from './style.css?inline'
import { registerFiles } from './session/Files'
import filesCss from './session/files.css?inline'

interface Access {
  can(key: string): boolean
  subscribe(refresh: () => void): () => void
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
  ctx.inject(['access.state', 'authorizationState'], active => {
    const access = active.get('access.state') as Access
    const auth = active.get('authorizationState') as {
      getSnapshot(): {
        ready: boolean; scope: string; revision: number
        state?: { role: string; approval: string; enabled: boolean; capabilities: string[] }
      } | undefined
      subscribe(update: () => void): () => void
    }
    active.effect(() => {
      let release: (() => void) | undefined
      let previous = ''
      function update() {
        const snapshot = auth.getSnapshot()
        const state = snapshot?.state
        const signedIn = snapshot?.ready && snapshot.scope === 'session' && state?.enabled
          && state.approval === 'approved' && state.capabilities.includes('system.self.access')
        const library = access.can('rag.library')
        const settings = access.can('rag-evaluation.view') && access.can('rag-evaluation.settings')
        const rights = { edit: library, documents: library, search: library }
        const next = JSON.stringify([snapshot?.revision, signedIn, library, settings])
        if (previous === next) return
        previous = next
        release?.()
        release = undefined
        if (!signedIn) return
        const controller = new AbortController()
        const api = new Api(controller.signal)
        const stops: (() => void)[] = []
        stops.push(registerFiles(active, api))
        if (library) {
          const pages = extensionPages(active)
          stops.push(
            active.slots.inject('main', () => active.slots.register({
              name: 'main', key: id, children: ragSlots, inject: () => ({ api, pages, rights }),
            }, Page)),
            active.slots.inject('sidebar.panellist', () => active.slots.register({
              name: 'sidebar.panellist', id, order: 15, label: () => '知识库',
            }, Icon)),
          )
        }
        if (settings) {
          // Publish availability only while this account has a live settings factory.
          stops.push(active.slots.registerFactory({ name: 'rag.settings', scope: 'root' },
            () => createElement(Settings, { api })))
          stops.push(active.provide('rag.settings.state', Object.freeze({ slot: 'rag.settings' as const })))
        }
        release = () => {
          controller.abort()
          for (const stop of stops.reverse()) stop()
        }
      }
      const stop = access.subscribe(update)
      const stopAuth = auth.subscribe(update)
      update()
      return () => { stopAuth(); stop(); release?.() }
    }, 'ui-rag: authorized pages and document links')
  })
}
