import type { AuthenticationPersistenceV1 } from './authentication.js'
import type { IdentityPersistenceV1 } from './identity.js'
import type { AccessPersistenceV1 } from './access.js'

export type IamPersistenceV1 = AuthenticationPersistenceV1 & IdentityPersistenceV1 & AccessPersistenceV1
