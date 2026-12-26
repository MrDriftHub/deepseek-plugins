import type { Context } from '@deepseek-ai/cordis'
import { closeTopModal } from '@deepseek-ai/dsh-client-ui-primitives'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { MemberSettings, PersonalCenterLauncher, type AccountSettingsInjected } from '../settings/AccountSettings.tsx'
import { createAccountProfile } from '../services/account-profile.ts'
import { NS as ACCOUNT_NS } from '../locales/account.ts'
import { watchIdentity } from '../state/identity-watch.ts'
import { IDENTITY_CHANGED_EVENT } from '../state/events.ts'

export function registerAccount(ctx: Context) {

  ctx.effect(() => {
    const account = createAccountProfile()
    const authorization = ctx.authorizationState
    const openLogin = (url: string): void => window.location.replace(url)
    const title = ctx.locale.bind(ACCOUNT_NS)
    const accountSettings = (): AccountSettingsInjected => ({ hooks: { account: account.source }, openLogin })
    const removeLauncher = ctx.slots.inject('settings.launcher', () => ctx.slots.register({
      name: 'settings.launcher', priority: -100, locale: ACCOUNT_NS, inject: accountSettings,
    }, PersonalCenterLauncher))
    let removeMemberSettings: (() => void) | undefined
    let stopIdentityWatch: (() => void) | undefined
    const invalidate = (): void => { window.dispatchEvent(new Event(IDENTITY_CHANGED_EVENT)) }
    const syncMemberSettings = (): void => {
      const state = authorization.getSnapshot()?.state
      if (state?.role === 'member' && state.capabilities.includes('system.self.settings')) {
        stopIdentityWatch ??= watchIdentity('/auth/state/v1/watch', invalidate, () => { void authorization.refresh() })
      } else {
        stopIdentityWatch?.()
        stopIdentityWatch = undefined
      }
      if (state?.role !== 'member' || !state.capabilities.includes('system.self.access')) {
        removeMemberSettings?.()
        removeMemberSettings = undefined
        return
      }
      removeMemberSettings ??= ctx.slots.inject('sidebar.settings', () => {
        const view = createSnapshotStore(false)
        const removeShortcut = ctx.shortcuts.register({
          id: 'settings.open' as ShortcutCommandId, label: () => title('settings'), aliases: ['settings', 'preferences'],
          defaults: {
            'desktop:macos': { code: 'Comma', modifiers: ['primary'] },
            'desktop:windows': { code: 'Comma', modifiers: ['primary'] },
            'desktop:linux': { code: 'Comma', modifiers: ['primary'] },
            'web:macos': { code: 'Comma', modifiers: ['primary', 'alt'] },
            'web:windows': { code: 'Comma', modifiers: ['primary', 'alt'] },
          },
          regions: ['page', 'editable', 'terminal'], modals: ['settings'],
          resolve: ({ modal }) => {
            if (modal !== null && modal !== 'settings') return { status: 'blocked', reason: 'modal' }
            return { status: 'handled', run: () => {
              if (modal === 'settings') closeTopModal(document)
              else view.set(true)
            } }
          },
        })
        const removeSlot = ctx.slots.register({
          name: 'sidebar.settings', locale: ACCOUNT_NS,
          inject: () => ({ account: account.source, view, shortcuts: ctx.shortcuts.catalog, openLogin }),
        }, MemberSettings)
        return () => {
          removeShortcut()
          removeSlot()
        }
      })
    }
    const unsubscribe = authorization.subscribe(syncMemberSettings)
    syncMemberSettings()
    const refresh = (): void => { void account.refresh() }
    const visible = (): void => { if (document.visibilityState === 'visible') refresh() }
    const identityChanged = (): void => account.invalidate()
    window.addEventListener('focus', refresh)
    window.addEventListener(IDENTITY_CHANGED_EVENT, identityChanged)
    document.addEventListener('visibilitychange', visible)
    const reconnect = ctx.on('connection/reset', identityChanged)
    refresh()

    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener(IDENTITY_CHANGED_EVENT, identityChanged)
      document.removeEventListener('visibilitychange', visible)
      reconnect()
      removeLauncher()
      unsubscribe()
      stopIdentityWatch?.()
      removeMemberSettings?.()
      account.dispose()
    }
  }, 'user-auth: personal center and session actions')
}
