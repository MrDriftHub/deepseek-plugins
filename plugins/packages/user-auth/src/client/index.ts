import type { Context } from '@deepseek-ai/cordis'
import { createElement } from 'react'
import { closeTopModal, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import { ManagementController } from './management/controller.ts'
import { ManagementPage, ManagementToast, type PageInjected } from './management/Page.tsx'
import { en as managementEn, NS as MANAGEMENT_NS, zh as managementZh } from './management/locales.ts'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { AccountSettings, AdministratorSignOut, MemberSettings, MemberSignOut, SettingsButton, type AccountSettingsInjected } from './account/AccountSettings.tsx'
import { createAccountProfile } from './account/account-profile.ts'
import { en as accountEn, NS as ACCOUNT_NS, zh as accountZh } from './account/locales.ts'
import { createAuthorizationState } from './authorization-state.ts'
import { registerEntryNavigation } from './navigation/entry-navigation.ts'

const MANAGEMENT_PANEL_ID = 'user-management' as MainPanelId
/** An identity change triggers a server recheck. Event data carries no authority. */
export const IDENTITY_CHANGED_EVENT = 'dsh:identity-changed'
export const inject = ['slots', 'locale', 'layout', 'connection', 'shortcuts']

function UsersIcon({ size }: { size: number }) {
  return createElement('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    createElement('circle', { cx: 8, cy: 6, r: 3 }), createElement('path', { d: 'M2 17v-2c0-4 12-4 12 0v2zM14 3a3 3 0 0 1 0 6m2 3c2 .5 3 1.5 3 3v2' }))
}

function UserManagementMenuItem({ openManagement, onDismiss, t }: PropsRuntime<'sidebar.panellist.actions'>
  & PropsLocale<typeof MANAGEMENT_NS> & { openManagement(): void }) {
  return createElement(MenuItemButton, {
    icon: createElement(UsersIcon, { size: 16 }),
    onSelect: () => { onDismiss(); openManagement() },
    children: t('title'),
  })
}

function registerUserManagementNavigation(ctx: Context): () => void {
  const title = ctx.locale.bind(MANAGEMENT_NS)
  let primary: boolean | undefined
  let removeEntry: (() => void) | undefined
  const sync = (): void => {
    // DSH renders the More menu inside the global panel list, which needs a panel.
    const needsPrimary = !ctx.slots.entriesOfSlot('sidebar.panellist').some(({ options }) => options.id !== MANAGEMENT_PANEL_ID)
    if (primary === needsPrimary) return
    primary = needsPrimary
    removeEntry?.()
    removeEntry = needsPrimary
      ? ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: MANAGEMENT_PANEL_ID, order: 20, locale: MANAGEMENT_NS,
        label: () => title('title'),
      }, UsersIcon))
      : ctx.slots.inject('sidebar.panellist.actions', () => ctx.slots.register({
        name: 'sidebar.panellist.actions', id: MANAGEMENT_PANEL_ID, order: 20, locale: MANAGEMENT_NS,
        inject: () => ({ openManagement: () => ctx.layout.selectPanel(MANAGEMENT_PANEL_ID) }),
      }, UserManagementMenuItem))
  }
  const unsubscribe = ctx.slots.subscribe('sidebar.panellist', sync)
  sync()
  return () => { unsubscribe(); removeEntry?.() }
}

/** Register user administration, account Settings and sidebar sign-out. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.provide('authorizationState', createAuthorizationState(() => ctx)), 'user-auth: authorization state')
  ctx.effect(() => ctx.locale.register(MANAGEMENT_NS, { en: managementEn, zh: managementZh }), 'user-auth: management dictionaries')
  ctx.effect(() => ctx.locale.register(ACCOUNT_NS, { en: accountEn, zh: accountZh }), 'user-auth: account dictionaries')
  const registerSidebarNavigation = registerEntryNavigation(ctx)

  // Administrator surface: account list, review and role actions.
  ctx.effect(() => {
    const controller = new ManagementController()
    let removeNavigation: (() => void) | undefined
    let identityStream: EventSource | undefined
    let streamRetry: ReturnType<typeof setTimeout> | undefined
    let recovery: ReturnType<typeof setTimeout> | undefined
    let recoveryDeadline = Date.now() + 300000

    const updateNavigation = (): void => {
      const access = controller.getSnapshot().access
      if (access === 'error' && Date.now() < recoveryDeadline && recovery === undefined) {
        recovery = setTimeout(() => { recovery = undefined; void controller.refreshIdentity() }, 5000)
      } else if (access === 'allowed' || access === 'forbidden') {
        clearTimeout(recovery)
        recovery = undefined
      }
      if (access !== 'allowed') {
        identityStream?.close()
        identityStream = undefined
        removeNavigation?.()
        removeNavigation = undefined
        return
      }
      if (!identityStream && streamRetry === undefined && typeof EventSource !== 'undefined') {
        const stream = new EventSource('/auth/manage/v1/watch')
        identityStream = stream
        const invalidate = (): void => {
          if (identityStream !== stream) return
          identityStream = undefined
          stream.close()
          window.dispatchEvent(new Event(IDENTITY_CHANGED_EVENT))
        }
        stream.addEventListener('identity-changed', invalidate)
        stream.onerror = () => {
          if (identityStream !== stream) return
          streamRetry = setTimeout(() => { streamRetry = undefined; updateNavigation() }, 2000)
          invalidate()
        }
      }
      if (!removeNavigation) {
        const removeFoldedEntries = registerSidebarNavigation()
        const removeManagementEntry = registerUserManagementNavigation(ctx)
        removeNavigation = () => { removeManagementEntry(); removeFoldedEntries() }
      }
    }
    const unsubscribe = controller.subscribe(updateNavigation)
    const removePage = ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: MANAGEMENT_PANEL_ID, locale: MANAGEMENT_NS,
      inject: (): PageInjected => ({ controller }),
    }, ManagementPage))
    const removeToast = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'user-management-toast', locale: MANAGEMENT_NS,
      inject: (): PageInjected => ({ controller }),
    }, ManagementToast))
    const refresh = (): void => { recoveryDeadline = Date.now() + 300000; void controller.refreshIdentity() }
    const visible = (): void => { if (document.visibilityState === 'visible') refresh() }
    const identityChanged = (): void => controller.invalidateIdentity()
    window.addEventListener('focus', refresh)
    window.addEventListener(IDENTITY_CHANGED_EVENT, identityChanged)
    document.addEventListener('visibilitychange', visible)
    const reconnect = ctx.on('connection/reset', refresh)
    refresh()

    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener(IDENTITY_CHANGED_EVENT, identityChanged)
      document.removeEventListener('visibilitychange', visible)
      clearTimeout(streamRetry)
      clearTimeout(recovery)
      reconnect()
      identityStream?.close()
      unsubscribe()
      removeNavigation?.()
      removePage()
      removeToast()
      controller.dispose()
    }
  }, 'user-auth: management page, access and navigation lifecycle')

  ctx.effect(() => {
    const account = createAccountProfile()
    const authorization = ctx.authorizationState
    const openLogin = (url: string): void => window.location.replace(url)
    const title = ctx.locale.bind(ACCOUNT_NS)
    const accountSettings = (): AccountSettingsInjected => ({ hooks: { account: account.source }, openLogin })
    const removeLauncher = ctx.slots.inject('settings.launcher', () => ctx.slots.register({
      name: 'settings.launcher', priority: -100, locale: ACCOUNT_NS,
    }, SettingsButton))
    const removeActions = ctx.slots.inject('settings.general.item', () => ctx.slots.register({
      name: 'settings.general.item', id: 'account-actions', order: 99, locale: ACCOUNT_NS,
      inject: accountSettings,
    }, AccountSettings))
    const removeAdministratorSignOut = ctx.slots.inject('settings.general.item', () => ctx.slots.register({
      name: 'settings.general.item', id: 'account-sign-out', order: 101, locale: ACCOUNT_NS,
      inject: accountSettings,
    }, AdministratorSignOut))
    const removeSignOut = ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
      name: 'sidebar.footer.action', id: 'account-sign-out', locale: ACCOUNT_NS,
      inject: () => ({ account: account.source, authorization, openLogin }),
    }, MemberSignOut))
    let removeMemberSettings: (() => void) | undefined
    const syncMemberSettings = (): void => {
      const state = authorization.getSnapshot()?.state
      if (state?.role !== 'member' || !state.capabilities.includes('feature.settings')) {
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
        const stream = new EventSource('/auth/state/v1/watch')
        const invalidate = (): void => { window.dispatchEvent(new Event(IDENTITY_CHANGED_EVENT)) }
        stream.addEventListener('identity-changed', invalidate)
        stream.onerror = () => { void authorization.refresh() }
        return () => {
          stream.close()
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
      removeActions()
      removeAdministratorSignOut()
      removeSignOut()
      unsubscribe()
      removeMemberSettings?.()
      account.dispose()
    }
  }, 'user-auth: Settings and sidebar account actions')
}
