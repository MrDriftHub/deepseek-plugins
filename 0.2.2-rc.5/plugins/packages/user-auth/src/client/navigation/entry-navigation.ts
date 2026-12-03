import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { EntryMenuContent, type EntryMenuInjected, type EntryRegion } from './EntryMenuContent.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from './entry-navigation-locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    platformEntryNavigation: keyof typeof en
  }
}

/** Preserve folded entries and return the registration for the administrator's sidebar menu. */
export function registerEntryNavigation(ctx: Context): () => () => void {
  const locale = 'platformEntryNavigation' as const
  ctx.effect(() => ctx.locale.register(locale, { de, en, es, fr, ja, pt, ru, zh }))
  const pluginNavigation = createSnapshotStore(false)
  ctx.inject(['pluginNavigation'], scope => scope.effect(() => {
    pluginNavigation.set(true)
    return () => pluginNavigation.set(false)
  }, 'platform plugin navigation presence'))

  const inject = (region: EntryRegion): (() => EntryMenuInjected) => () => ({
    region,
    hooks: { pluginNavigation },
    browsePlugins: () => ctx.get('pluginNavigation')?.openList(),
  })
  ctx.slots.inject('conversation.session.header.views.actions', () => ctx.slots.register({
    name: 'conversation.session.header.views.actions', id: 'platform-entry-navigation', locale, inject: inject('conversation'),
  }, EntryMenuContent))
  ctx.slots.inject('sidebar.right.tab.guide.actions', () => ctx.slots.register({
    name: 'sidebar.right.tab.guide.actions', id: 'platform-entry-navigation', locale, inject: inject('rightbar'),
  }, EntryMenuContent))
  return () => ctx.slots.inject('sidebar.panellist.actions', () => ctx.slots.register({
    name: 'sidebar.panellist.actions', id: 'platform-entry-navigation', locale, inject: inject('sidebar'),
  }, EntryMenuContent))
}
