import { RagError, requireValue } from '../contracts/state.js'
import { pgvector } from './pgvector.js'

export const vectorStores = { pgvector }

export function ledgerStore(config) {
  return vectorStores[config.engine]?.ledgerStore?.(config) ?? config
}

export function sameVectorDestination(a, b) {
  if (a.engine !== b.engine) return false
  return vectorStores[a.engine]?.sameDestination?.(a, b) ?? (a.address === b.address)
}

// The current store shares its driver pool and prepared indexes across queries.
// A retired adapter stays alive until all requests using it have completed.
export class VectorAccess {
  constructor(factories) {
    this.factories = factories
    this.active = null
    this.tasks = new Set()
    this.closed = false
  }
  async use(config, secret, operation) {
    requireValue(!this.closed, 503, '向量存储已关闭')
    const id = JSON.stringify(config)
    let entry = this.active
    let retired
    if (entry?.id !== id) {
      const old = entry
      entry = { id, store: this.factories[config.engine].open(config, secret), users: 0 }
      this.active = entry
      if (old && !old.users) retired = old.store.close()
    }
    entry.users++
    const request = Promise.resolve(retired).then(() => operation(entry.store))
    this.tasks.add(request)
    try {
      return await request
    } catch (e) {
      if (e instanceof RagError) throw e
      throw new RagError(503, '向量存储不可用，请检查连接、扩展和读写权限')
    } finally {
      this.tasks.delete(request)
      entry.users--
      if (!entry.users && entry !== this.active) await entry.store.close()
    }
  }
  async close() {
    this.closed = true
    await Promise.allSettled(this.tasks)
    if (this.active) await this.active.store.close()
  }
}
export async function withVectors(factory, config, key, fn) {
  let store
  try {
    store = factory[config.engine].open(config, key)
    return await fn(store)
  } catch (e) {
    if (e instanceof RagError) throw e
    throw new RagError(503, '向量存储不可用，请检查连接、扩展和读写权限')
  } finally {
    if (store) await store.close()
  }
}
