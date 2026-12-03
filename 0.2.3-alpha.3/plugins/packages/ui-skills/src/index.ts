import type { Context } from '@deepseek-ai/cordis'
import type { KvFacet } from '@deepseek-ai/dsh-storage'
import { MarketError } from './contract.js'
import { createHostState } from './host-state.js'
import { SkillMarketStore } from './store.js'
import { hasInstallationTargets, mountCentralMarket } from './central-http.js'
import { mountCentralSkills } from './central-skills.js'
import { validLinuxPath } from './ssh-skill-writer.js'

export const name = 'skill-marketplace'

export interface MarketConfig {
  /** Name of the official storage backend serving the shared catalogue. */
  readonly storageBackend?: string
  /** Absolute Node executable on the execution machine. */
  readonly nodeExecutable?: string
}

export interface MarketStorage {
  store(): Promise<SkillMarketStore>
}

interface StorageHub {
  readonly backend: {
    names(): string[]
    get(name: string): { readonly kv?: KvFacet } | undefined
  }
}

export function apply(ctx: Context, config: MarketConfig = {}): void {
  if (config.nodeExecutable !== undefined && !validLinuxPath(config.nodeExecutable)) {
    throw new Error('Skill marketplace requires an absolute Linux Node executable')
  }
  const nodeExecutable = config.nodeExecutable ?? 'node'
  const host = createHostState(ctx, accountId => hasInstallationTargets(ctx, accountId))
  let opened: Promise<SkillMarketStore> | undefined
  let closed = false
  const storage: MarketStorage = {
    async store() {
      if (closed) throw new MarketError('MARKET_UNAVAILABLE', 503)
      return opened ??= openStore(ctx, config).catch(error => {
        opened = undefined
        throw error
      })
    },
  }
  ctx.effect(() => async () => {
    closed = true
    if (opened) await opened.then(store => store.close(), () => {})
  }, 'skill-marketplace: catalogue connection')

  const invalidateSkills = mountCentralSkills(ctx, storage, host)
  mountCentralMarket(ctx, storage, host, nodeExecutable, invalidateSkills)
}

async function openStore(ctx: Context, config: MarketConfig): Promise<SkillMarketStore> {
  const hub = ctx.get('storage') as StorageHub | undefined
  if (!hub) throw new MarketError('MARKET_UNAVAILABLE', 503)
  const names = hub.backend.names()
  const backendName = config.storageBackend ?? (names.length === 1 ? names[0] : undefined)
  const kv = backendName === undefined ? undefined : hub.backend.get(backendName)?.kv
  if (!kv) throw new MarketError('MARKET_UNAVAILABLE', 503)
  return SkillMarketStore.open(kv)
}
