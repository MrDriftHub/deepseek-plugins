/** Shared navigation for the skill store and personal skill management. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { MarketPage, ShopIcon } from './Page.tsx'
import { NS, en, zh } from './locales.ts'

export const inject = ['slots', 'locale']
const PANEL_ID = 'skill-marketplace' as MainPanelId

/**
 * Contribute a localized page and its policy-discoverable sidebar entry.
 * @param ctx Plugin context owning both registrations.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'skill-marketplace: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PANEL_ID, locale: NS,
  }, MarketPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 12, locale: NS, label: () => t('title'),
  }, ShopIcon))
}
