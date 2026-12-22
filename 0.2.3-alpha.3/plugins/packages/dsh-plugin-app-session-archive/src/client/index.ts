import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { DataPage, DataIcon } from './Page.tsx'
import { canManageData, createOperations, openingDeletionAvailability, type AccountSource } from './api.ts'
import { en, NS, zh } from './locales.ts'

export const inject = ['slots', 'locale', 'connection', 'workspaces', 'sessions', 'authorizationState']
const panelId = 'data-management' as MainPanelId

export function apply(ctx: Context): void {
  const account = ctx.get('authorizationState') as AccountSource
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'data-management: dictionaries')
  const t = ctx.locale.bind(NS)

  ctx.inject(['access.state'], active => {
    const access = active.get('access.state') as { can(key: string): boolean; when(key: string, mount: () => () => void): () => void }
    active.effect(() => access.when('archive.view', () => {
      const tabs = (['unarchived', 'archived'] as const).filter(tab => access.can('archive.view.' + tab))
      if (!tabs.length || !canManageData(account.getSnapshot())) return () => {}
      const scope = new AbortController()
      const hint = tabs.includes('archived') ? openingDeletionAvailability() : false
      const operations = createOperations(ctx, account, scope.signal, tabs, hint)
      const removeMain = ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main', key: panelId, locale: NS, inject: () => ({ operations, tabs }),
      }, DataPage))
      const removeEntry = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: panelId, order: 14, locale: NS, label: () => t('title'),
      }, DataIcon))
      return () => {
        scope.abort()
        removeEntry()
        removeMain()
      }
    }), 'data-management: account navigation')
  })
}
