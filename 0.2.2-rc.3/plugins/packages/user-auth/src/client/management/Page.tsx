import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { accountAuthorized, accountProtected, type Account, type AccountAction, type AccountState } from './contracts.ts'
import type { ManagementController } from './controller.ts'
import type { ManagementTranslate, NS } from './locales.ts'
import { Toast, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { NEW_PASSWORD_PATTERN } from '../../password-policy.ts'
import css from './page.css?inline'

export interface PageInjected { readonly controller: ManagementController }
export type PageProps = PropsRuntime<'main'> & InjectFace<PageInjected> & PropsLocale<typeof NS>
export type ManagementToastProps = PropsRuntime<'shell.overlay'> & InjectFace<PageInjected> & PropsLocale<typeof NS>

export function ManagementToast({ controller, t }: ManagementToastProps) {
  const { notice } = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  if (!notice) return null
  const { kind, seq } = notice
  const success = kind === 'saved' || kind === 'initialPasswordSaved'
  return <Toast key={seq} text={t(kind)} tone={success ? 'success' : undefined} icon={<IconWarningOutlineRegular />} onDone={() => controller.dismissNotice(seq)} />
}
type Confirmation = {
  readonly account: Account
  readonly trigger: HTMLButtonElement
  readonly action: Exclude<AccountAction, 'authorize'>
}
const STATES: readonly AccountState[] = ['all', 'pending', 'available', 'rejected', 'disabled']
const USAGE_TONE = { unopened: 'pending', enabled: 'approved', disabled: 'rejected' } as const
const TABLE_COLUMNS = ['displayName', 'role', 'approval', 'usage', 'createdAt', 'actions'] as const

function Glyph({ kind }: { kind: 'search' | 'down' | 'previous' | 'next' | 'check' }) {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === 'search' ? <><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></>
      : kind === 'down' ? <path d="m5 8 5 5 5-5" />
        : kind === 'previous' ? <path d="m12 4-6 6 6 6" />
          : kind === 'next' ? <path d="m8 4 6 6-6 6" />
            : <path d="m4.5 10 3.5 3.5 7.5-7.5" />}
  </svg>
}

function useOutsideDismiss(open: boolean, anchor: RefObject<HTMLDivElement>, dismiss: () => void): void {
  useEffect(() => {
    if (!open) return
    const pointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.current?.contains(event.target)) dismiss()
    }
    document.addEventListener('pointerdown', pointer, true)
    return () => document.removeEventListener('pointerdown', pointer, true)
  }, [open, anchor, dismiss])
}

function movePopupFocus(event: KeyboardEvent<HTMLDivElement>, popup: HTMLDivElement | null, escape: () => void): void {
  if (!popup) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    escape()
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const options = [...popup.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  if (options.length === 0) return
  const index = options.findIndex(option => option === document.activeElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
    : event.key === 'ArrowDown' ? (index + 1) % options.length
      : index <= 0 ? options.length - 1 : index - 1
  event.preventDefault()
  options[next]?.focus()
}

interface Choice<T> { readonly value: T; readonly label: string }

function Dropdown<T extends string | number>({ label, value, options, disabled, above = false, onChange, className }: {
  label: string; value: T; options: readonly Choice<T>[]; disabled: boolean; above?: boolean; onChange: (value: T) => void; className?: string
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null)
  const listId = useId()
  const selected = options.find(option => option.value === value)
  const visible = open && !disabled
  const dismiss = () => { setOpen(false) }
  const closeAndFocus = () => { dismiss(); trigger.current?.focus() }
  useOutsideDismiss(visible, anchor, dismiss)
  useLayoutEffect(() => {
    if (visible) popup.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
  }, [visible])
  useEffect(() => { if (disabled) dismiss() }, [disabled])
  return <div ref={anchor} className={'dsh-um-dropdown' + (className ? ' ' + className : '')} data-above={above}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) dismiss() }}
    onKeyDown={event => movePopupFocus(event, popup.current, closeAndFocus)}>
    <button ref={trigger} type="button" className="dsh-um-dropdown-trigger" role="combobox"
      aria-label={label} aria-haspopup="listbox" aria-controls={visible ? listId : undefined} aria-expanded={visible}
      disabled={disabled} onClick={() => setOpen(current => !current)} onKeyDown={event => {
        if (!visible && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault()
          setOpen(true)
        }
      }}>
      <span className="dsh-um-choice-label">{selected?.label}</span>
      <Glyph kind="down" />
    </button>
    {visible && <div ref={popup} id={listId} role="listbox" aria-label={label} className="dsh-um-popover dsh-um-options">
      {options.map(option => <button key={option.value} type="button" role="option" aria-selected={option.value === value}
        tabIndex={-1} onClick={() => { closeAndFocus(); if (option.value !== value) onChange(option.value) }}>
        <span className="dsh-um-choice-label">{option.label}</span>
        <span className="dsh-um-choice-check">{option.value === value && <Glyph kind="check" />}</span>
      </button>)}
    </div>}
  </div>
}

function RowActions({ account, disabled, change, t }: {
  account: Account; disabled: boolean;
  change: (action: AccountAction, trigger: HTMLButtonElement) => void; t: ManagementTranslate
}) {
  const accessAction = accountAuthorized(account) ? 'revoke' : 'authorize'
  return <div className="dsh-um-row-actions" role="group" aria-label={t('actionsFor', { name: account.displayName || account.username })}>
    <button type="button" disabled={disabled} data-action={accessAction}
      onClick={event => change(accessAction, event.currentTarget)}>{t(accessAction)}</button>
    <button type="button" disabled={disabled} data-action="reset"
      onClick={event => change('reset', event.currentTarget)}>{t('reset')}</button>
    <button type="button" disabled={disabled} data-action="delete"
      onClick={event => change('delete', event.currentTarget)}>{t('delete')}</button>
  </div>
}

function Dialog({ title, detail, busy, cancel, trigger, children }: {
  title: string; detail?: string; busy: boolean; cancel: () => void; trigger: HTMLButtonElement; children: ReactNode
}) {
  const dialog = useRef<HTMLDivElement>(null)
  const titleId = useId(), detailId = useId()
  useEffect(() => {
    const table = dialog.current?.closest('[data-user-management-page]')?.querySelector<HTMLElement>('[data-user-management-scroll]')
    dialog.current?.querySelector<HTMLElement>('[data-um-dialog-focus], button:not(:disabled)')?.focus()
    return () => {
      if (trigger.isConnected && !trigger.disabled) trigger.focus()
      else if (table?.isConnected) table.focus()
    }
  }, [trigger])
  return <div className="dsh-um-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) cancel() }}>
    <div ref={dialog} className="dsh-um-modal" role="dialog" aria-modal="true"
      aria-labelledby={titleId} aria-describedby={detail ? detailId : undefined} onKeyDown={event => {
        if (event.key === 'Escape' && !busy) { event.stopPropagation(); cancel() }
        if (event.key === 'Tab') {
          const controls = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? [])]
          if (controls.length === 0) { event.preventDefault(); return }
          const first = controls[0], last = controls.at(-1)
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }
      }}>
      <h2 id={titleId}>{title}</h2>
      {detail && <p id={detailId} className="dsh-um-dialog-detail">{detail}</p>}
      {children}
    </div>
  </div>
}

function ConfirmDialog({ value, controller, busy, t, cancel }: {
  value: Confirmation; controller: ManagementController; busy: boolean; t: ManagementTranslate; cancel: () => void
}) {
  const title = { revoke: 'confirmRevoke', reset: 'confirmReset', delete: 'confirmDelete' } as const
  const detail = { revoke: 'revokeDetail', reset: 'resetDetail', delete: 'deleteDetail' } as const
  const confirm = async () => {
    const result = await controller.change(value.account, value.action)
    if (result !== 'failed') cancel()
  }
  return <Dialog title={t(title[value.action], { name: value.account.displayName || value.account.username })}
    detail={t(detail[value.action])} busy={busy} cancel={cancel} trigger={value.trigger}>
    <div className="dsh-um-modal-actions">
      <button type="button" onClick={cancel} disabled={busy}>{t('cancel')}</button>
      <button type="button" className="dsh-um-danger" onClick={() => { void confirm() }} disabled={busy}>{t(busy ? 'saving' : value.action)}</button>
    </div>
  </Dialog>
}

function InitialPasswordDialog({ controller, trigger, busy, t, cancel }: {
  controller: ManagementController; trigger: HTMLButtonElement; busy: boolean; t: ManagementTranslate; cancel: () => void
}) {
  const passwordInput = useRef<HTMLInputElement>(null)
  const close = () => {
    if (passwordInput.current !== null) passwordInput.current.value = ''
    cancel()
  }
  const save = async (password: string) => {
    const result = await controller.setInitialPassword(password)
    if (result === 'saved') close()
  }
  return <Dialog title={t('initialPassword')} busy={busy} cancel={close} trigger={trigger}>
    <form noValidate onSubmit={event => {
      event.preventDefault()
      const input = passwordInput.current
      if (busy || input === null) return
      if (!input.validity.valid) {
        controller.showInitialPasswordError(input.validity.valueMissing)
        input.focus()
        return
      }
      void save(input.value)
    }}>
      <input ref={passwordInput} name="password" className="dsh-um-password-input" type="password" autoComplete="new-password"
        aria-label={t('initialPasswordInput')} placeholder={t('passwordLength')} data-um-dialog-focus=""
        pattern={NEW_PASSWORD_PATTERN} required disabled={busy} />
      <div className="dsh-um-modal-actions">
        <button type="button" onClick={close} disabled={busy}>{t('cancel')}</button>
        <button type="submit" className="dsh-um-primary" disabled={busy}>{t(busy ? 'saving' : 'save')}</button>
      </div>
    </form>
  </Dialog>
}

function UserListSkeleton() {
  return Array.from({ length: 5 }, (_, row) => (
    <tr key={row} aria-hidden="true" className="dsh-um-skeleton-row">
      {TABLE_COLUMNS.map(column => <td key={column} className={column === 'actions' ? 'dsh-um-action-cell' : undefined}>
        <span className="dsh-um-skeleton-line" />
      </td>)}
    </tr>
  ))
}

/** Only the table scrolls. The toolbar and pagination occupy their own grid rows. */
export function ManagementPage({ controller, t }: PageProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const [search, setSearch] = useState(state.filters.search)
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const [passwordTrigger, setPasswordTrigger] = useState<HTMLButtonElement>()
  useEffect(() => controller.activate(), [controller])
  useEffect(() => {
    if (search === state.filters.search) return
    const timer = setTimeout(() => controller.setFilters({ search }), 250)
    return () => clearTimeout(timer)
  }, [controller, search, state.filters.search])
  useEffect(() => { setConfirmation(undefined); setPasswordTrigger(undefined) }, [state.access, state.canManage, state.userId])
  const { list, filters, loading } = state
  const count = list?.total ?? 0
  const pageSize = list?.pageSize ?? filters.pageSize
  const pages = Math.max(1, Math.ceil(count / pageSize))
  const selectedPage = Math.min(list?.page ?? filters.page, pages)
  const pageNumbers = [...new Set([1, selectedPage - 1, selectedPage, selectedPage + 1, pages])].filter(page => page >= 1 && page <= pages).sort((a, b) => a - b)
  const canOperate = state.canManage && !loading && state.busyId === undefined
  const inaccessible = state.access !== 'allowed'
  const error = state.error
  const listPending = state.access === 'checking' || (!inaccessible && list === undefined && error === undefined)
  return <section className="dsh-user-management" lang={t('dateLocale')} aria-label={t('title')} data-user-management-page="">
    <style>{css}</style>
    <header className="dsh-um-header">
      <h1 className="dsh-um-title">{t('title')}</h1>
      <div className="dsh-um-toolbar">
        <div className="dsh-um-filters">
          <label className="dsh-um-search">
            <input type="search" aria-label={t('search')} placeholder={t('search')} value={search} disabled={inaccessible}
              onChange={event => setSearch(event.currentTarget.value)} />
            <Glyph kind="search" />
          </label>
          <div className="dsh-um-filter-group">
            <span className="dsh-um-filter-label" aria-hidden="true">{t('statusFilterLabel')}</span>
            <Dropdown label={t('statuses')} value={filters.state} disabled={inaccessible}
              options={STATES.map(value => ({ value, label: t(value) }))}
              onChange={value => controller.setFilters({ state: value })} />
          </div>
          <div className="dsh-um-filter-group">
            <span className="dsh-um-filter-label" aria-hidden="true">{t('roleFilterLabel')}</span>
            <Dropdown label={t('roles')} value={filters.role} disabled={inaccessible}
              options={(['all', 'admin', 'member'] as const).map(value => ({ value, label: t(value === 'all' ? 'allRoles' : value) }))}
              onChange={value => controller.setFilters({ role: value })} />
          </div>
        </div>
        {state.canManage && <button type="button" className="dsh-um-initial-password" disabled={!canOperate}
          onClick={event => setPasswordTrigger(event.currentTarget)}>{t('initialPassword')}</button>}
      </div>
    </header>
    {listPending && <span className="dsh-um-visually-hidden" role="status">{t('loading')}</span>}
    <div className="dsh-um-table-scroll" role="region" aria-label={t('title')} tabIndex={0} aria-busy={loading || listPending} data-user-management-scroll="">
      <table><thead><tr>{TABLE_COLUMNS.map(key => <th key={key} scope="col">{t(key)}</th>)}</tr></thead>
        <tbody>{listPending ? <UserListSkeleton /> : list?.items.map(account => {
          const usage = account.approval !== 'approved' ? 'unopened' : account.enabled ? 'enabled' : 'disabled'
          return <tr key={account.id}>
            <td>{account.displayName || account.username}</td><td>{t(account.role)}</td>
            <td><span className={'dsh-um-badge dsh-um-' + account.approval}>{t(account.approval)}</span></td>
            <td><span className={'dsh-um-badge dsh-um-usage-badge dsh-um-' + USAGE_TONE[usage]}>{t(usage)}</span></td>
            <td><time dateTime={new Date(account.createdAt).toISOString()}>{new Date(account.createdAt).toLocaleDateString(t('dateLocale'), { year: 'numeric', month: '2-digit', day: '2-digit' })}</time></td>
            <td className="dsh-um-action-cell">{state.canManage ? <RowActions account={account}
              disabled={!canOperate || accountProtected(account)} t={t}
              change={(action, trigger) => {
                if (action === 'authorize') void controller.change(account, action)
                else setConfirmation({ account, action, trigger })
              }} /> : <span className="dsh-um-muted">—</span>}</td>
          </tr>
        })}
        {!listPending && list?.items.length === 0 && <tr><td colSpan={TABLE_COLUMNS.length}>
          <p className="dsh-um-empty" role="status">{t('empty')}</p>
        </td></tr>}
        </tbody>
      </table>
      {error && <p className="dsh-um-load-error" role="alert">{t(error)}</p>}
    </div>
    <footer className="dsh-um-footer" data-user-management-pagination=""><span>{list && t('total', { count })}</span><nav aria-label={t('pagination')}>
      <Dropdown label={t('pageSize')} value={pageSize} disabled={inaccessible} above className="dsh-um-page-size"
        options={[20, 50, 100].map(value => ({ value, label: t('perPage', { count: value }) }))}
        onChange={value => controller.setFilters({ pageSize: value })} />
      <button type="button" className="dsh-um-icon-button" aria-label={t('previous')} disabled={loading || selectedPage <= 1 || inaccessible} onClick={() => controller.setFilters({ page: selectedPage - 1 })}><Glyph kind="previous" /></button>
      {pageNumbers.map((page, index) => <span className="dsh-um-page-item" key={page}>{index > 0 && page - pageNumbers[index - 1]! > 1 && <span className="dsh-um-ellipsis" aria-hidden="true">…</span>}<button type="button" aria-label={t('page', { page })} aria-current={page === selectedPage ? 'page' : undefined} className={page === selectedPage ? 'dsh-um-primary' : undefined} disabled={loading || inaccessible} onClick={() => controller.setFilters({ page })}>{page}</button></span>)}
      <button type="button" className="dsh-um-icon-button" aria-label={t('next')} disabled={loading || selectedPage >= pages || inaccessible} onClick={() => controller.setFilters({ page: selectedPage + 1 })}><Glyph kind="next" /></button>
    </nav></footer>
    {confirmation && <ConfirmDialog key={confirmation.account.id + confirmation.action} value={confirmation} controller={controller} busy={state.busyId !== undefined} t={t}
      cancel={() => setConfirmation(current => current === confirmation ? undefined : current)} />}
    {passwordTrigger && <InitialPasswordDialog controller={controller} trigger={passwordTrigger} busy={state.busyId !== undefined} t={t}
      cancel={() => setPasswordTrigger(undefined)} />}
  </section>
}
