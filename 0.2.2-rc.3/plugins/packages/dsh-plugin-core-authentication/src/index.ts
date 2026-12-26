import { AuthCore, AuthError, type AuthIdentity, type AuthUser } from './server/services/account-store.js'
import { Config, type AuthConfig } from './server/config/runtime.js'
import { DesktopAuthentication } from './server/services/desktop.js'
import { providerKey } from './server/slots/providers.js'

export { providerKey }
export type { AuthenticationProvider, AuthenticationProviders } from './server/slots/providers.js'
export type { AccountSlotsV1 } from './contracts/appearance.js'

export { Config, AuthCore, AuthError, DesktopAuthentication }
export type { DesktopIdentity } from './server/services/desktop.js'
export type { AuthConfig, AuthIdentity, AuthUser }
export type { AuthSession, AuthOptions } from './server/services/account-store.js'
export type { UserIdentityService, PersonalSystemStatus } from './contracts/identity.js'
export type { AuthAuthorization, AuthCapability, AuthAccountChange, AuthProfileBinding, AuthState, DesktopBrowserBinding, ManagedAccount } from './contracts/identity.js'
export type { AccountDeletion, AccountLifecycleState, AccountLifecycle } from './contracts/identity.js'

export { accountLifecycleKey } from './contracts/events.js'
export { UserAuthentication } from './server/services/authentication.js'
export { inject, apply } from './server/index.js'
export type { AccountRepository, AuthRepository, DeviceRepository } from './server/slots/persistence.js'
