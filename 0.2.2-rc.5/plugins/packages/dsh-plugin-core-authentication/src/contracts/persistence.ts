/** Host-only Cordis service persistence.iam, version 1. No database-specific types. */

export interface Account {
  id: string
  username: string
  displayName: string
  createdAt: number
  credentialVersion: number
  password: { algorithm: 'scrypt-v1'; salt: string; digest: string }
  role: 'admin' | 'member'
  approval: 'pending' | 'approved' | 'rejected'
  disabled: boolean
  settingsAccess: boolean
  version: number
  reviewedAt?: number
}
export interface Session {
  id: string
  userId: string
  credentialVersion: number
  authorizationVersion: number
  createdAt: number
  expiresAt: number
  desktopBrowser?: true
}
export interface Device { deviceId: string; sessionId: string; browserSessionIds?: string[] }
export interface Deletion { id: string; version: number; format: 'account-deletion-v1' }

export interface AccountWrite {
  /** Delete this account's prior logins in the account transaction. */
  revokeSessions: boolean
  /** Enlist directory and grant writes. Failure aborts every change. */
  stage?(transaction: object): Promise<void>
}

export interface AuthenticationPersistenceV1 {
  readonly version: 1
  readonly authentication: {
    readResetPassword(): Promise<string | undefined>
    saveResetPassword(value: string, authorize: () => void): Promise<void>
    load(): Promise<{users: [string, Account | Deletion][]; sessions: [string, Session][]}>
    saveUser(user: Account, options?: AccountWrite): Promise<void>
    deleteUser(deletion: Deletion): Promise<void>
    saveSession(hash: string, session: Session): Promise<void>
    removeSessions(hashes: string[]): Promise<void>
    loadBinding(): Promise<{userId: string; boundAt: number} | null>
    saveBinding(binding: {userId: string; boundAt: number}): Promise<void>
    loadDevices(): Promise<[string, Device][]>
    saveDevice(hash: string, device: Device): Promise<void>
    removeDevice(hash: string): Promise<void>
  }
}
