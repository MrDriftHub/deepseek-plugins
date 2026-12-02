/** Public HTTP contract; all authorization decisions belong to the server. */
export type AccountRole = 'admin' | 'member'
export type AccountApproval = 'pending' | 'approved' | 'rejected'
export type AccountState = 'all' | 'pending' | 'available' | 'rejected' | 'disabled'
export type AccountAction = 'authorize' | 'revoke' | 'reset' | 'delete'
export interface Account {
  readonly id: string
  readonly username: string
  readonly displayName: string
  readonly createdAt: number
  readonly role: AccountRole
  readonly settingsAccess: boolean
  readonly approval: AccountApproval
  readonly enabled: boolean
  readonly version: number
  readonly protected?: boolean
}
export const accountProtected = (account: Account): boolean => account.protected === true || account.username === 'root'
export const accountAuthorized = (account: Account): boolean => account.approval === 'approved' && account.enabled
export interface Identity {
  readonly user: { readonly id: string }
  readonly authorization: {
    readonly role: AccountRole
    readonly approval: AccountApproval
    readonly enabled: boolean
    readonly version: number
    readonly capabilities: readonly string[]
  }
}
export interface AccountList {
  readonly items: readonly Account[]
  readonly total: number
  readonly page: number
  readonly pageSize: number
  readonly counts: Readonly<Record<AccountState, number>>
}
export interface Filters {
  readonly search: string
  readonly state: AccountState
  readonly role: 'all' | AccountRole
  readonly page: number
  readonly pageSize: number
}
export type ErrorMessage = 'loadFailed' | 'identityFailed' | 'forbidden' | 'expired' | 'conflict' | 'lastAdmin' | 'invalidState' | 'protectedAccount' | 'weakPassword' | 'actionFailed'
export interface ManagementSnapshot {
  readonly access: 'checking' | 'allowed' | 'forbidden' | 'error'
  readonly userId?: string
  readonly canManage: boolean
  readonly filters: Filters
  readonly list?: AccountList
  readonly loading: boolean
  readonly busyId?: string
  readonly error?: ErrorMessage
  readonly notice?: { readonly kind: ErrorMessage | 'refreshFailed' | 'saved' | 'initialPasswordSaved' | 'initialPasswordRequired'; readonly seq: number }
}
