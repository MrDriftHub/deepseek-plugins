import type { Context } from '@deepseek-ai/cordis'
import { MarketError } from '../../contracts/market.js'
import type { MarketRepository, SkillsPersistenceV1 } from '../../contracts/persistence.js'
import { bindings } from './bindings.js'

export interface MarketStorage {
  store(): Promise<MarketRepository>
}

export function createMarketStorage(ctx: Context): MarketStorage {
  const persistence = ctx.get('persistence.skills') as SkillsPersistenceV1
  if (persistence?.version !== 1 || typeof persistence.open !== 'function')
    throw new MarketError('MARKET_UNAVAILABLE', 503)
  let opened: Promise<MarketRepository> | undefined
  let closed = false
  const storage: MarketStorage = {
    async store() {
      if (closed) throw new MarketError('MARKET_UNAVAILABLE', 503)
      return opened ??= persistence.open(bindings).catch(error => {
        opened = undefined
        throw error
      })
    },
  }
  ctx.effect(() => async () => {
    closed = true
    if (opened) await opened.then(store => store.close(), () => {})
  }, 'skill-marketplace: catalogue connection')
  return storage
}
