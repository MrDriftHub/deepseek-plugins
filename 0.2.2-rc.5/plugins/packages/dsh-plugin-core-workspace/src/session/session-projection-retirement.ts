import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import {
  SessionProjectionCache, projectionCacheDomainSpec, type CheckpointRecord,
  Config as cacheConfig, type Config as CacheConfig,
} from '@deepseek-ai/dsh-session-projection-cache'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { centralSessionDirectoryKey, type CentralSessionDirectory } from './central-session-state.js'

export const projectionRetirementKey = 'enterpriseSessionProjectionRetirement'

export interface ProjectionRetirement {
  forget(id: SessionId): Promise<boolean>
}

export const name = 'account-session-projection-cache'
export const inject = ['storageDomain', centralSessionDirectoryKey]
export const Config: typeof cacheConfig = cacheConfig

/** Own the original cache's public domain lease and keep its published readers. */
export async function apply(ctx: Context, config: CacheConfig): Promise<void> {
  const directory = ctx.get(centralSessionDirectoryKey) as CentralSessionDirectory
  const storage = ctx.storageDomain
  await ctx.isolate('storageDomain').plugin(async scope => {
    scope.provide('storageDomain', {
      async open(spec: typeof projectionCacheDomainSpec) {
        if (spec !== projectionCacheDomainSpec) throw new Error('Unexpected projection cache domain')
        const domain = await storage.open(spec)
        const table = domain.table('sessions')
        const guarded = new Proxy(table, {
          get(target, key) {
            if (key === 'put') {
              return (id: SessionId, checkpoint: CheckpointRecord) => directory.isDeletedOrDeleting(id)
                ? Promise.resolve()
                : target.put(id, checkpoint)
            }
            const member = Reflect.get(target, key, target)
            return typeof member === 'function' ? member.bind(target) : member
          },
        })
        const retirement: ProjectionRetirement = { forget: id => table.delete(id) }
        scope.provide(projectionRetirementKey, Object.freeze(retirement))
        return new Proxy(domain, {
          get(target, key) {
            if (key === 'table') return () => guarded
            const member = Reflect.get(target, key, target)
            return typeof member === 'function' ? member.bind(target) : member
          },
        })
      },
    })
    await scope.plugin(SessionProjectionCache, config)
  })
}
