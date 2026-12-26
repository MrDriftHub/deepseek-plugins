/** Validate the account provider's durable snapshot before admitting sessions. */
import { AuthError } from '../../contracts/identity.js'
import type { AuthAccountState, AuthRole, AuthUser, ManagedAccount } from '../../contracts/identity.js'

export interface PasswordHash { algorithm: 'scrypt-v1'; salt: string; digest: string }
export interface UserRecord extends AuthUser {
  password: PasswordHash; credentialVersion: number; disabled: boolean
  role: AuthRole; approval: ManagedAccount['approval']; version: number; reviewedAt?: number
  settingsAccess: boolean
}
export interface SessionRecord {
  id: string; userId: string; credentialVersion: number; authorizationVersion: number; createdAt: number; expiresAt: number
  desktopBrowser?: true
}
export interface DeletedUserRecord { readonly format: 'account-deletion-v1'; readonly id: string; readonly version: number }

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const USERNAME = /^[a-z0-9][a-z0-9_.-]{2,63}$/
export const ROOT_USERNAME = 'root'
export const TOKEN = /^[A-Za-z0-9_-]{43}$/
export const TOKEN_HASH = /^[0-9a-f]{64}$/
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function base64(value: unknown, bytes: number): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value)
    && Buffer.from(value, 'base64url').length === bytes && Buffer.from(value, 'base64url').toString('base64url') === value
}

export function publicUser(user: UserRecord): AuthUser {
  return { id: user.id, username: user.username, displayName: user.displayName, createdAt: user.createdAt }
}

export function managedAccount(user: UserRecord): ManagedAccount {
  return { ...publicUser(user), role: user.role, approval: user.approval, enabled: !user.disabled, version: user.version,
    settingsAccess: user.settingsAccess,
    ...(user.reviewedAt === undefined ? {} : { reviewedAt: user.reviewedAt }),
    ...(user.username === ROOT_USERNAME ? { protected: true } : {}) }
}

export function accountState(user: UserRecord): Exclude<AuthAccountState, 'all'> {
  return user.disabled ? 'disabled' : user.approval === 'approved' ? 'available' : user.approval
}

export function parseUser(key: string, value: unknown): UserRecord {
  if (!record(value) || !UUID.test(key) || value.id !== key || typeof value.username !== 'string'
    || !USERNAME.test(value.username) || typeof value.displayName !== 'string' || value.displayName.trim() !== value.displayName
    || [...value.displayName].length < 1 || [...value.displayName].length > 80 || /[\p{Cc}\p{Cf}]/u.test(value.displayName)
    || !integer(value.createdAt) || !integer(value.credentialVersion) || value.credentialVersion < 1
    || typeof value.disabled !== 'boolean' || !record(value.password) || value.password.algorithm !== 'scrypt-v1'
    || !base64(value.password.salt, 16) || !base64(value.password.digest, 32)
    || (value.role !== undefined && value.role !== 'admin' && value.role !== 'member')
    || (value.approval !== undefined && value.approval !== 'pending' && value.approval !== 'approved' && value.approval !== 'rejected')
    || (value.version !== undefined && (!integer(value.version) || value.version < 1))
    || (value.settingsAccess !== undefined && typeof value.settingsAccess !== 'boolean')
    || (value.reviewedAt !== undefined && !integer(value.reviewedAt))) throw new AuthError('MALFORMED_AUTH_STORAGE', 503)
  // Incomplete legacy authority is never inferred from Host ownership or registration order.
  const complete = value.role !== undefined && value.approval !== undefined && value.version !== undefined
  return {
    id: key, username: value.username, displayName: value.displayName, createdAt: value.createdAt,
    credentialVersion: value.credentialVersion, disabled: value.disabled,
    role: complete ? value.role as AuthRole : 'member',
    approval: complete ? value.approval as ManagedAccount['approval'] : 'pending',
    version: complete ? value.version as number : 1,
    settingsAccess: complete && value.settingsAccess === true,
    ...(complete && value.reviewedAt !== undefined ? { reviewedAt: value.reviewedAt as number } : {}),
    password: { algorithm: 'scrypt-v1', salt: value.password.salt, digest: value.password.digest },
  }
}

export function parseDeletion(key: string, value: unknown): DeletedUserRecord | undefined {
  if (!record(value) || value.format !== 'account-deletion-v1') return undefined
  if (!UUID.test(key) || value.id !== key || !integer(value.version) || value.version < 3
    || Object.keys(value).length !== 3) throw new AuthError('MALFORMED_AUTH_STORAGE', 503)
  return { format: 'account-deletion-v1', id: key, version: value.version }
}

export function parseSession(key: string, value: unknown): SessionRecord {
  if (!TOKEN_HASH.test(key) || !record(value) || typeof value.id !== 'string' || !UUID.test(value.id)
    || typeof value.userId !== 'string' || !UUID.test(value.userId) || !integer(value.credentialVersion)
    || value.credentialVersion < 1 || !integer(value.createdAt) || !integer(value.expiresAt)
    || value.expiresAt <= value.createdAt || (value.desktopBrowser !== undefined && value.desktopBrowser !== true)
    || (value.authorizationVersion !== undefined && (!integer(value.authorizationVersion) || value.authorizationVersion < 1))) throw new AuthError('MALFORMED_AUTH_STORAGE', 503)
  return { id: value.id, userId: value.userId, credentialVersion: value.credentialVersion, authorizationVersion: value.authorizationVersion as number | undefined ?? 1,
    createdAt: value.createdAt, expiresAt: value.expiresAt, ...(value.desktopBrowser === true ? { desktopBrowser: true } : {}) }
}
