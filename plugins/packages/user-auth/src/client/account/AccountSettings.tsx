import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { IconSettingsOutlineMedium, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { AccountProfile, AccountSource } from './account-profile.ts'
import type { AccountKey, NS } from './locales.ts'
import { Toast } from '../../../../../shared/client/Toast.js'
import { NEW_PASSWORD_PATTERN } from '../../password-policy.ts'
import type { AuthorizationStateService } from '../authorization-state.ts'
import css from './account-settings.css?inline'

export type AccountSettingsInjected = { hooks: { account: AccountSource }; openLogin(url: string): void }
type AccountSettingsProps = PropsRuntime<'settings.general.item'> & InjectFace<AccountSettingsInjected> & PropsLocale<typeof NS>
type SettingsButtonProps = Pick<PropsRuntime<'settings.launcher'>, 'wide' | 'settingsOpen' | 'settingsShortcut' | 'openSettings'> & PropsLocale<typeof NS>
type SignOutInjected = { openLogin(url: string): void }
export type MemberSettingsInjected = {
  account: AccountSource
  view: SnapshotStore<boolean>
  shortcuts: Shortcuts['catalog']
  openLogin(url: string): void
}
const SIGN_OUT_TIMEOUT_MS = 8000

export function SettingsButton({ wide, settingsOpen, settingsShortcut, openSettings, t }: SettingsButtonProps) {
  const label = t('settings')
  return <>
    <style>{css}</style>
    <button type="button" className="dsh-account-settings-trigger" data-compact={!wide}
      aria-label={label} aria-haspopup="dialog" aria-expanded={settingsOpen} aria-keyshortcuts={settingsShortcut?.aria}
      onClick={() => openSettings()}>
      <IconSettingsOutlineMedium size={16} aria-hidden="true" />
      {wide && <span>{label}</span>}
    </button>
  </>
}

export function MemberSignOut({ wide, authorization, account, ...props }:
  PropsRuntime<'sidebar.footer.action'> & PropsLocale<typeof NS> & SignOutInjected & {
    account: AccountSource
    authorization: AuthorizationStateService
  }) {
  const state = useSyncExternalStore(authorization.subscribe, authorization.getSnapshot)?.state
  const profile = useSyncExternalStore(account.subscribe, account.getSnapshot)
  if (state?.role !== 'member' || profile?.role !== 'member') return null
  return <>
    <style>{css}</style>
    <SignOutAction appearance={wide ? 'sidebar' : 'compact'} {...props} />
  </>
}

export function MemberSettings({ wide, t, account, view, shortcuts, openLogin }:
  PropsRuntime<'sidebar.settings'> & PropsLocale<typeof NS> & MemberSettingsInjected) {
  const open = useSyncExternalStore(view.subscribe, view.getSnapshot)
  const profile = useSyncExternalStore(account.subscribe, account.getSnapshot)
  const catalog = useSyncExternalStore(shortcuts.subscribe, shortcuts.getSnapshot)
  const shortcut = catalog.find(entry => entry.id === 'settings.open')
  return <>
    <SettingsButton wide={wide} settingsOpen={open} openSettings={() => view.set(true)} t={t}
      settingsShortcut={shortcut?.keys.length ? { keys: shortcut.keys, aria: shortcut.aria } : undefined} />
    <Modal open={open} title={t('settings')} closeLabel={t('close')} shortcutModal="settings" onClose={() => view.set(false)}>
      <div className="dsh-account-actions">
        <PasswordAction profile={profile} openLogin={openLogin} t={t} />
      </div>
    </Modal>
  </>
}

function loginDestination(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = value === '/auth/login' ? new URL(value, window.location.origin) : new URL(value)
    if ((url.protocol === 'https:' || (url.protocol === 'http:' && window.location.protocol === 'http:')) && url.pathname === '/auth/login'
      && !url.username && !url.password && !url.search && !url.hash) return url.href
  } catch {
    // An invalid destination cannot open a login document.
  }
  return undefined
}

function failureMessage(code: unknown, status: number): AccountKey {
  if (code === 'INVALID_CREDENTIALS') return 'incorrectCurrentPassword'
  if (code === 'WEAK_PASSWORD') return 'weakPassword'
  if (status === 401 || status === 403) return 'expired'
  if (status === 429) return 'passwordRateLimited'
  return 'actionFailed'
}

function SignOutAction({ appearance, openLogin, t }:
  PropsLocale<typeof NS> & SignOutInjected & { appearance: 'settings' | 'sidebar' | 'compact' }) {
  const sidebar = appearance !== 'settings'
  const compact = appearance === 'compact'
  const pending = useRef(false)
  const [signingOut, setSigningOut] = useState(false)
  const [failed, setFailed] = useState(false)

  async function signOut(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setSigningOut(true)
    setFailed(false)
    try {
      // Revocation can remove the action before its HTTP response arrives.
      const response = await fetch('/auth/profile/v1/logout', {
        method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS),
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: '{}',
      })
      const value = await response.json()
      const loginUrl = response.ok && value?.ok === true ? loginDestination(value.loginUrl) : undefined
      if (loginUrl === undefined) { setFailed(true); return }
      openLogin(loginUrl + '#signed-out')
    } catch {
      setFailed(true)
    } finally {
      pending.current = false
      setSigningOut(false)
    }
  }

  const label = t(signingOut ? 'signingOut' : 'signOut')
  const button = <button type="button" className={sidebar ? 'dsh-account-sign-out' : undefined} data-compact={sidebar ? compact : undefined}
    aria-label={label} disabled={signingOut} aria-busy={signingOut} onClick={() => void signOut()}>
    {sidebar && <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8.75 13h-5.5V2.75h5.5M3.25 2.75 7 4.25v10.5L3.25 13" />
      <path d="M9.25 8h4.5m-2-2 2 2-2 2" />
    </svg>}
    {!compact && <span>{label}</span>}
  </button>
  return <>
    {compact ? <Tooltip label={label}>{button}</Tooltip> : button}
    {failed && <Toast text={t('signOutFailed')} tone="error" onDone={() => setFailed(false)} />}
  </>
}

function AccountDialog({ title, trigger, busy, cancel, children }: {
  title: string; trigger: HTMLButtonElement; busy: boolean; cancel(): void; children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    element.querySelector<HTMLElement>('[data-account-autofocus]')?.focus()
    return () => {
      element.querySelector('form')?.reset()
      if (element.open) element.close()
      if (trigger.isConnected) trigger.focus()
    }
  }, [trigger])
  return <dialog ref={dialog} className="dsh-account-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}
    onKeyDown={event => { if (event.key === 'Escape' || event.key === 'Tab') event.stopPropagation() }}
    onCancel={event => { event.preventDefault(); if (!busy) cancel() }}>
    <h2 id={titleId}>{title}</h2>
    {children}
  </dialog>
}

export function AccountSettings({ useAccount, openLogin, t }: AccountSettingsProps) {
  const profile = useAccount(value => value)
  if (!profile || profile.passwordManagedByDeployment) return null
  return <div className="dsh-account-actions">
    <style>{css}</style>
    <PasswordAction profile={profile} openLogin={openLogin} t={t} />
  </div>
}

export function AdministratorSignOut({ useAccount, openLogin, t }: AccountSettingsProps) {
  if (useAccount(profile => profile?.role) !== 'admin') return null
  return <div className="dsh-account-actions dsh-account-version-action">
    <style>{css}</style>
    <SignOutAction appearance="settings" openLogin={openLogin} t={t} />
  </div>
}

function PasswordAction({ profile, openLogin, t: translate }: PropsLocale<typeof NS> & {
  profile: AccountProfile | undefined
  openLogin(url: string): void
}) {
  const request = useRef<AbortController | undefined>(undefined)
  const [dialog, setDialog] = useState<HTMLButtonElement>()
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string }>()
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => { if (!profile) setDialog(undefined) }, [profile])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), 4000)
    return () => clearTimeout(timer)
  }, [toast])

  function openPassword(trigger: HTMLButtonElement): void {
    if (request.current) return
    setToast(undefined)
    setDialog(trigger)
  }

  function closePassword(): void {
    setToast(undefined)
    setDialog(undefined)
  }

  function showFailure(key: AccountKey): void {
    setToast({ message: translate(key) })
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (request.current || !profile) return
    const form = event.currentTarget
    const invalid = form.querySelector<HTMLInputElement>('input:invalid')
    if (invalid) {
      const label = invalid.labels?.[0]?.textContent?.trim()
      if (invalid.validity.valueMissing && label) setToast({ message: translate('requiredField', { field: label }) })
      else showFailure('weakPassword')
      invalid.focus()
      return
    }
    const values = new FormData(form)
    const currentPassword = values.get('currentPassword'), newPassword = values.get('newPassword')
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') return
    if (newPassword !== values.get('confirmPassword')) {
      showFailure('passwordMismatch')
      form.querySelector<HTMLInputElement>('[name="confirmPassword"]')?.focus()
      return
    }
    const pending = request.current = new AbortController()
    setBusy(true)
    setToast(undefined)
    try {
      const response = await fetch('/auth/profile/v1/password', {
        method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: pending.signal,
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const value = await response.json().catch(() => undefined)
      if (pending.signal.aborted) return
      if (!response.ok) { showFailure(failureMessage(value?.error?.code, response.status)); return }
      const loginUrl = value?.ok === true ? loginDestination(value.loginUrl) : undefined
      if (!loginUrl) { showFailure('actionFailed'); return }
      form.reset()
      openLogin(loginUrl)
    } catch {
      if (!pending.signal.aborted) showFailure('actionFailed')
    } finally {
      if (pending.signal.aborted) form.reset()
      request.current = undefined
      if (!pending.signal.aborted) setBusy(false)
    }
  }

  if (!profile || profile.passwordManagedByDeployment) return null
  return <>
    <button type="button" aria-haspopup="dialog"
      onClick={event => openPassword(event.currentTarget)}>{translate('changePassword')}</button>
    {dialog && <AccountDialog title={translate('changePassword')}
      trigger={dialog} busy={busy} cancel={closePassword}>
      {toast && <Toast text={toast.message} tone="error" />}
      <form noValidate onSubmit={event => void submitPassword(event)} aria-busy={busy}>
        <fieldset disabled={busy}>
          <div className="dsh-account-password-fields">
            <label>{translate('currentPassword')}<input data-account-autofocus="" name="currentPassword" type="password" autoComplete="current-password" required /></label>
            <label>{translate('newPassword')}<input name="newPassword" type="password" autoComplete="new-password" placeholder={translate('passwordLength')} pattern={NEW_PASSWORD_PATTERN} required /></label>
            <label>{translate('confirmPassword')}<input name="confirmPassword" type="password" autoComplete="new-password" pattern={NEW_PASSWORD_PATTERN} required /></label>
          </div>
          <div className="dsh-account-dialog-actions">
            <button type="button" onClick={closePassword}>{translate('cancel')}</button>
            <button type="submit" className="dsh-account-primary">{translate(busy ? 'saving' : 'save')}</button>
          </div>
        </fieldset>
      </form>
    </AccountDialog>}
  </>
}
