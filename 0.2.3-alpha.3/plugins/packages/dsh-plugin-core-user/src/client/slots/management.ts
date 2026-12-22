import { createElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { IconUserOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { Page } from '../pages/UserManagementPage'
import { NS, en, zh, Words } from '../locales/messages'
import { sections, type AccessState, type Management } from '../../contracts/management'
import layout from '../styles/layout.css?inline'
import tables from '../styles/tables.css?inline'
import organizations from '../styles/organizations.css?inline'
import dialogs from '../styles/dialogs.css?inline'
import responsive from '../styles/responsive.css?inline'

const css = [layout, tables, organizations, dialogs, responsive].join('\n')

export function registerManagementPanel(ctx: Context) {
  const state = ctx.get('access.state') as AccessState
  const management = ctx.get('access.management') as Management
  const id = NS as MainPanelId
  ctx.effect(() => ctx.locale.register(NS, { zh:{title:zh.title}, en:{title:en.title} }), 'user: labels')
  const title = ctx.locale.bind(NS)
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.appendChild(style)
    let release: (() => void) | undefined
    function update() {
      if (!state.can('accounts.view') || !sections.some(key => state.can(key))) {
        release?.()
        release = undefined
        return
      }
      if (release) return
      const panel = ctx.slots.inject('main', () => ctx.slots.register({name:'main',key:id,locale:NS},
        ({t}) => createElement(Words.Provider,{value:t('title') === en.title ? en : zh},createElement(Page,{state,management}))))
      const menu = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name:'sidebar.panellist',id,locale:NS,order:20,label:() => title('title'),
      }, IconUserOutlineRegular))
      release = () => {
        if (ctx.layout.panelInfo.getSnapshot().activePanelId === id) ctx.layout.selectPanel(null)
        menu()
        panel()
      }
    }
    const stop = state.subscribe(update)
    update()
    return () => { stop(); release?.(); style.remove() }
  }, 'user: management panel and navigation')
}
