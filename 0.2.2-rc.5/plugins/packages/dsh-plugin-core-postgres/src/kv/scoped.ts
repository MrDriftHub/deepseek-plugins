import type { Context } from '@deepseek-ai/cordis'
import { storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import type { KvFacet, StorageBackend } from '@deepseek-ai/dsh-storage'

const backendKey = storageBackendServiceKey('postgres')
export const inject = [backendKey]

export function scoped(ctx: Context, ...allowed: string[]) {
  const backend = ctx.get(backendKey) as StorageBackend
  const kv: KvFacet = {
    async open(descriptor) {
      const request = { ...descriptor, tables: [...descriptor.tables] }
      if (!allowed.includes(request.name)) throw new Error('Storage unit outside service scope')
      return backend.kv!.open(request)
    },
  }
  return Object.freeze({ version: 1, backend: 'postgres', kv: Object.freeze(kv) })
}
