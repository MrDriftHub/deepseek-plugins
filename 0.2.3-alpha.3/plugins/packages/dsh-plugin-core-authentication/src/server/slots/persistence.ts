import type { AuthenticationPersistenceV1 } from '../../contracts/persistence.js'

export interface RelatedWrite {
  readonly auditByCaller?: boolean
  stage(transaction: object): Promise<void>
  committed(): void
}

type Accounts = AuthenticationPersistenceV1['authentication']
export type AccountRepository = Pick<Accounts, 'load' | 'saveUser' | 'deleteUser' | 'saveSession' | 'removeSessions'>
export type AuthRepository = Pick<Accounts, 'loadBinding' | 'saveBinding' | 'readResetPassword' | 'saveResetPassword'>
export type DeviceRepository = Pick<Accounts, 'loadDevices' | 'saveDevice' | 'removeDevice'>
export type Persistence = AuthenticationPersistenceV1
