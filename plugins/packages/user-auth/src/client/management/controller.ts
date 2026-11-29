import type { Account, AccountAction, AccountList, ErrorMessage, Filters, Identity, ManagementSnapshot } from './contracts.ts'
import { accountAuthorized, accountProtected } from './contracts.ts'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>
type MutationResult = 'saved' | 'stale' | 'failed' | 'unavailable'
const BASE = '/auth/manage/v1'
class RequestError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}
const INITIAL: ManagementSnapshot = {
  access: 'checking', canManage: false, loading: false,
  filters: { search: '', state: 'all', role: 'all', page: 1, pageSize: 20 },
}
function errorKey(error: unknown): ErrorMessage {
  if (error instanceof RequestError) {
    if (error.code === 'ACCOUNT_PROTECTED') return 'protectedAccount'
    if (error.code === 'WEAK_PASSWORD') return 'weakPassword'
    if (error.status === 401) return 'expired'
    if (error.status === 403) return 'forbidden'
    if (['ACCOUNT_VERSION_CONFLICT', 'STALE_ACCOUNT'].includes(error.code)) return 'conflict'
    if (error.code === 'LAST_ADMINISTRATOR') return 'lastAdmin'
    if (error.code === 'INVALID_ACCOUNT_STATE') return 'invalidState'
  }
  return 'actionFailed'
}

/** A disposable root controller; request generations prevent stale commits. */
export class ManagementController {
  private snapshot: ManagementSnapshot = INITIAL
  private listeners = new Set<() => void>()
  private listRequest?: AbortController
  private identityRequest?: AbortController
  private mutationRequest?: AbortController
  private listGeneration = 0
  private identityGeneration = 0
  private noticeSequence = 0
  private active = 0
  private disposed = false

  constructor(private readonly fetcher: Fetch = (url, init) => fetch(url, init)) {}
  getSnapshot = (): ManagementSnapshot => this.snapshot
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private update(patch: Partial<ManagementSnapshot>): void {
    if (this.disposed) return
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }
  private showNotice(kind: NonNullable<ManagementSnapshot['notice']>['kind']): void {
    this.update({ notice: { kind, seq: ++this.noticeSequence } })
  }
  dismissNotice(seq: number): void {
    if (this.snapshot.notice?.seq === seq) this.update({ notice: undefined })
  }
  private async request<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
    const response = await this.fetcher(`${BASE}${path}`, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      cache: 'no-store', signal,
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    let data: unknown
    try { data = await response.json() } catch { data = undefined }
    if (!response.ok) {
      const record = data !== null && typeof data === 'object' ? data as Record<string, unknown> : {}
      const nested = record.error !== null && typeof record.error === 'object' ? record.error as Record<string, unknown> : {}
      const code = typeof record.code === 'string' ? record.code : typeof nested.code === 'string' ? nested.code : typeof record.error === 'string' ? record.error : 'HTTP_ERROR'
      throw new RequestError(response.status, code)
    }
    return data as T
  }
  private deny(error: ErrorMessage = 'forbidden'): void {
    this.identityRequest?.abort()
    this.identityGeneration++
    this.listRequest?.abort()
    this.listGeneration++
    this.mutationRequest?.abort()
    this.update({ access: 'forbidden', canManage: false, list: undefined, loading: false, busyId: undefined, error, notice: undefined })
  }
  /** Only this same-origin server response can make navigation available. */
  async refreshIdentity(): Promise<void> {
    if (this.disposed) return
    const generation = ++this.identityGeneration
    this.identityRequest?.abort()
    const request = this.identityRequest = new AbortController()
    try {
      const identity = await this.request<Identity>('/me', request.signal)
      if (this.disposed || generation !== this.identityGeneration) return
      const capabilities = identity?.authorization?.capabilities
      if (!Array.isArray(capabilities) || !capabilities.includes('platform.users.read')) { this.deny(); return }
      const wasAllowed = this.snapshot.access === 'allowed' && this.snapshot.userId === identity.user.id
      if (!wasAllowed) {
        this.listRequest?.abort()
        this.listGeneration++
        this.mutationRequest?.abort()
      }
      this.update({ access: 'allowed', userId: identity.user.id, canManage: capabilities.includes('platform.users.manage'), error: undefined, ...(!wasAllowed ? { list: undefined, loading: false, busyId: undefined, notice: undefined } : {}) })
      if (this.active > 0 && (!wasAllowed || this.snapshot.list === undefined)) await this.reload()
    } catch (error) {
      if (this.disposed || request.signal.aborted || generation !== this.identityGeneration) return
      if (error instanceof RequestError && [401, 403].includes(error.status)) this.deny(errorKey(error))
      else {
        this.listRequest?.abort()
        this.listGeneration++
        this.update({ access: 'error', canManage: false, list: undefined, loading: false, error: 'identityFailed', notice: undefined })
      }
    }
  }
  activate(): () => void {
    this.active++
    if (this.snapshot.access === 'allowed') void this.reload()
    return () => { this.active = Math.max(0, this.active - 1) }
  }
  /** A public identity notification invalidates cached access; its payload grants nothing. */
  invalidateIdentity(): void {
    if (this.disposed) return
    this.listRequest?.abort()
    this.listGeneration++
    this.mutationRequest?.abort()
    this.update({ access: 'checking', canManage: false, list: undefined, loading: false, busyId: undefined, error: undefined, notice: undefined })
    void this.refreshIdentity()
  }
  setFilters(patch: Partial<Filters>): void {
    const current = this.snapshot.filters
    const filters = { ...current, ...patch }
    if ('search' in patch || 'state' in patch || 'role' in patch || 'pageSize' in patch) filters.page = 1
    const changed = filters.search !== current.search || filters.state !== current.state
      || filters.role !== current.role || filters.page !== current.page || filters.pageSize !== current.pageSize
    if (changed) this.update({ filters, list: undefined })
    void this.reload()
  }
  async reload(): Promise<void> {
    if (this.disposed || this.snapshot.access !== 'allowed') return
    const generation = ++this.listGeneration
    this.listRequest?.abort()
    const request = this.listRequest = new AbortController()
    const filters = this.snapshot.filters
    this.update({ loading: true, error: undefined,
      ...(this.snapshot.notice?.kind === 'refreshFailed' ? { notice: undefined } : {}),
    })
    const query = new URLSearchParams({ ...filters, page: String(filters.page), pageSize: String(filters.pageSize) })
    try {
      const list = await this.request<AccountList>(`/users?${query}`, request.signal)
      if (this.disposed || generation !== this.listGeneration) return
      const lastPage = Math.max(1, Math.ceil(list.total / filters.pageSize))
      if (filters.page > lastPage) {
        this.update({ filters: { ...filters, page: lastPage }, list: undefined })
        await this.reload()
        return
      }
      this.update({ list, loading: false })
    } catch (error) {
      if (this.disposed || request.signal.aborted || generation !== this.listGeneration) return
      if (error instanceof RequestError && [401, 403].includes(error.status)) this.deny(errorKey(error))
      else if (this.snapshot.list !== undefined) {
        this.update({ loading: false })
        this.showNotice('refreshFailed')
      } else this.update({ loading: false, error: 'loadFailed' })
    }
  }
  /** No agent entry point exists: this is called only by explicit page actions. */
  change(account: Account, action: AccountAction): Promise<MutationResult> {
    if ((action === 'authorize' && accountAuthorized(account)) || (action === 'revoke' && !accountAuthorized(account))) return Promise.resolve('unavailable')
    if (accountProtected(account)) return Promise.resolve('unavailable')
    return this.mutate<{ account?: Account; deleted?: boolean }>(
      `/users/${encodeURIComponent(account.id)}/${action}`, { version: account.version },
      result => action === 'delete' ? result?.deleted === true : result?.account?.id === account.id, account.id,
    )
  }
  setInitialPassword(password: string): Promise<MutationResult> {
    return this.mutate<{ ok?: boolean }>('/reset-password', { password }, result => result?.ok === true)
  }
  showInitialPasswordError(missing: boolean): void {
    this.showNotice(missing ? 'initialPasswordRequired' : 'weakPassword')
  }
  private async mutate<T>(path: string, input: Record<string, unknown>, valid: (result: T) => boolean, accountId?: string): Promise<MutationResult> {
    if (this.disposed || this.snapshot.access !== 'allowed' || !this.snapshot.canManage || this.snapshot.busyId !== undefined) return 'unavailable'
    const request = this.mutationRequest = new AbortController()
    this.update({ busyId: accountId ?? path, notice: undefined })
    try {
      const result = await this.request<T>(path, request.signal, input)
      if (this.disposed || request.signal.aborted || this.snapshot.access !== 'allowed') return 'unavailable'
      if (!valid(result)) throw new Error('Invalid account operation response')
      this.showNotice(accountId === undefined ? 'initialPasswordSaved' : 'saved')
      // A self change can revoke the current capability immediately.
      if (accountId !== undefined) {
        if (accountId === this.snapshot.userId) await this.refreshIdentity()
        await this.reload()
      }
      return this.snapshot.access === 'allowed' ? 'saved' : 'unavailable'
    } catch (error) {
      if (this.disposed || request.signal.aborted) return 'unavailable'
      if (error instanceof RequestError && error.code === 'ACCOUNT_PROTECTED') {
        this.showNotice('protectedAccount')
        await this.reload()
        return 'stale'
      }
      if (error instanceof RequestError && [401, 403].includes(error.status)) {
        this.deny(errorKey(error))
        return 'unavailable'
      }
      this.showNotice(errorKey(error))
      if (error instanceof RequestError && error.status === 409) {
        await this.reload()
        return 'stale'
      }
      return 'failed'
    } finally {
      if (!this.disposed && this.mutationRequest === request) {
        this.mutationRequest = undefined
        this.update({ busyId: undefined })
      }
    }
  }
  dispose(): void {
    this.disposed = true
    this.identityRequest?.abort()
    this.listRequest?.abort()
    this.mutationRequest?.abort()
    this.listeners.clear()
  }
}
