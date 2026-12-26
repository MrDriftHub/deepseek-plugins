import { permissions, changes } from '../contracts/directory.js'
import { createDirectory } from './repositories/directory.js'
import { exposeDirectory } from './services/directory.js'

export const name = 'core-identity'
export const inject = ['persistence.iam']

export async function apply(ctx) {
  ctx.inject(['access.permissions'], scope => {
    scope.effect(() => scope.get('access.permissions').register(permissions))
  })
  /** @type {import('../contracts/persistence.js').IdentityPersistenceV1} */
  const storage = ctx.get('persistence.iam')
  if (storage.version !== 1) throw new Error('Unsupported IAM persistence version')
  const directory = createDirectory(storage.identity, await storage.identity.load(), (kind, revision) => {
    ctx.emit(changes[kind ?? 'memberships'], { revision })
  })
  ctx.effect(() => () => directory.close(), 'identity: close membership directory')
  exposeDirectory(ctx, directory)
}
