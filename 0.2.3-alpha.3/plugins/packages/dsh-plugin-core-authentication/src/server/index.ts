import { type Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { Persistence } from './slots/persistence.js'
import { AuthCore } from './services/account-store.js'
import { authOrigin, type AuthConfig } from './config/runtime.js'
import { allowedHttpOrigins } from './http/request.js'
import type { AccountLifecycle } from '../contracts/identity.js'
import { accountCommands, accountPermissions } from './services/accounts.js'
import { mountIdentityControl } from './routes/control.js'
import { publishAccountChange } from './events/revocation.js'
import { recordAuth } from './events/audit.js'
import { providerKey } from './slots/providers.js'

import { accountLifecycleKey } from '../contracts/events.js'
import { UserAuthentication } from './services/authentication.js'
import { mountRoutes } from './routes/account.js'

export const inject = ['connection', 'webServer', 'persistence.iam']

/** Initialize the first operator of a new gateway account registry. */
async function bootstrapGateway(core: AuthCore): Promise<void> {
  const username = process.env.DSH_AUTH_BOOTSTRAP_USERNAME
  const password = process.env.DSH_AUTH_BOOTSTRAP_PASSWORD
  const initialized = core.listAccounts({ pageSize: 1 }).counts.all > 0
  if (initialized && username === undefined && password === undefined) return
  if (!username?.trim() || !password?.trim()) {
    throw new Error('Set both DSH_AUTH_BOOTSTRAP_USERNAME and DSH_AUTH_BOOTSTRAP_PASSWORD to initialize the account registry')
  }
  if (!initialized) await core.bootstrapAdministrator({ username, password })
}

/** Mount the account service and its public endpoints. */
export async function apply(ctx: Context, config: AuthConfig): Promise<void> {
  ctx.inject(['access.permissions'], scope => {
    const registry = scope.get('access.permissions') as { register(tree: object): () => void }
    scope.effect(() => registry.register(accountPermissions))
  })
  const proxySecret = config.admission === 'native' ? process.env.DSH_AUTH_PROXY_SECRET?.trim() || undefined : undefined
  if (proxySecret !== undefined && !/^[a-zA-Z0-9_-]{32,256}$/.test(proxySecret)) {
    throw new Error('DSH_AUTH_PROXY_SECRET must contain 32 to 256 URL-safe characters')
  }
  const httpOrigins = config.admission === 'native' && proxySecret === undefined
    ? allowedHttpOrigins(process.env.DSH_WEB_ALLOWED_ORIGINS) : undefined
  if (config.admission !== 'native') authOrigin(config.publicOrigin)
  credentialRef(config.claimCodeRef)
  const enterprise = config.admission === 'native' || process.env.DSH_ENTERPRISE_WEB === '1'
  const username = process.env.DSH_AUTH_BOOTSTRAP_USERNAME
  const password = process.env.DSH_AUTH_BOOTSTRAP_PASSWORD
  const deploymentAdministratorId = process.env.DSH_AUTH_DEPLOYMENT_ADMIN_ID
  if (config.admission === 'native' && !deploymentAdministratorId?.trim()) {
    throw new Error('Set DSH_AUTH_DEPLOYMENT_ADMIN_ID to the stable deployment administrator UUID')
  }
  if (enterprise && (!username?.trim() || !password?.trim())) {
    throw new Error('Set both DSH_AUTH_BOOTSTRAP_USERNAME and DSH_AUTH_BOOTSTRAP_PASSWORD to configure the deployment administrator')
  }
  const storage = ctx.get('persistence.iam') as Persistence
  if (storage.version !== 1) throw new Error('Unsupported IAM persistence version')
  const repository = storage.authentication
  let service: UserAuthentication | undefined
  const core = await AuthCore.open(repository, { ...config,
    ...(enterprise ? { deploymentAdministrator: { username: username!, password: password!, id: deploymentAdministratorId } } : {}),
    onSessionRevoked: id => service?.revokePeer(id),
    onAccountChanged: async (change, auditByCaller) => {
      try { ctx.emit('platform/account-lifecycle-changed') }
      catch { ctx.logger.warn('Account lifecycle observer could not refresh') }
      const audit = () => recordAuth(ctx, 'account.' + change.reason, 'success', change.actorId ?? 'system',
        { targetId: change.userId, authorizationVersion: change.authorizationVersion })
      try {
        await publishAccountChange(() => ctx.parallel('user-auth/account-changed', change),
          () => auditByCaller ? undefined : audit())
      } catch (error) {
        // The caller sees a failure on revocation errors. Keep the actual
        // committed account change visible independently of that failure.
        if (auditByCaller && change.reason !== 'delete') await audit()
        if (change.reason === 'delete') ctx.logger.warn('Committed account deletion notification could not be delivered')
        throw error
      }
    },
  })
  try { if (!enterprise) await bootstrapGateway(core) }
  catch (error) { await core.close(); throw error }
  // Only deployment settings require the optional management policy. Session
  // admission and account publication must work before access.authorize exists.
  let canManage: ((id: string) => boolean) | undefined
  ctx.inject(['access.authorize'], scope => {
    const access = scope.get('access.authorize') as { canAccount(id: string, key: string): boolean }
    scope.effect(() => {
      canManage = id => access.canAccount(id, 'accounts.manage')
      return () => { canManage = undefined }
    })
  })
  service = new UserAuthentication(ctx, core, repository, config, proxySecret, id => canManage?.(id) === true, httpOrigins)
  ctx.effect(() => () => service!.close(), 'authentication: admitted Peers')
  await service.initialize()
  const lifecycle: AccountLifecycle = {
    state: accountId => core.accountLifecycleState(accountId),
    deletions: () => core.accountDeletions(),
  }
  ctx.provide(accountLifecycleKey, Object.freeze(lifecycle))
  ctx.provide(providerKey, core.providers)
  const auth = service
  ctx.provide('authentication.accounts', accountCommands(ctx, core, () => auth.readResetPassword()))
  if (config.admission !== 'native') mountIdentityControl(ctx, auth, config)
  const sweep = setInterval(() => auth.sweep(), config.expirySweepMs)
  sweep.unref()
  ctx.effect(() => () => clearInterval(sweep), 'authentication: session expiration')
  await mountRoutes(ctx, auth, config)
}
