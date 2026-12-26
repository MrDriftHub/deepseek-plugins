/** The global settings page observes a snapshot of the official Host model catalog. */
import type { Context } from '../../contracts/runtime'

interface Effort {
  readonly id: string
  readonly name: string
}

export interface ModelOption {
  readonly provider: string
  readonly model: string
  readonly name: string
  readonly efforts: readonly Effort[]
}

interface Catalog {
  readonly groups: readonly {
    readonly id: string
    readonly models: readonly {
      readonly id: string
      readonly name: string
      readonly reasoning?: { readonly efforts: readonly Effort[] }
    }[]
  }[]
  readonly failures: readonly unknown[]
}

interface CatalogRemote {
  readonly session: { modelCatalog(): Promise<{ ok: true; value: Catalog } | { ok: false }> }
  $on(event: string, listener: () => void): () => void
}

interface ModelOptionsSnapshot {
  readonly status: 'idle' | 'loading' | 'ready' | 'partial' | 'error'
  readonly options: readonly ModelOption[]
}

export interface ModelOptionsFace {
  getSnapshot(): ModelOptionsSnapshot
  subscribe(listener: () => void): () => void
}

const EMPTY: ModelOptionsSnapshot = { status: 'idle', options: [] }
const LOAD_TIMEOUT_MS = 15_000

/** One observed read per plugin instance, using the same catalog RPC as the official pickers. */
export function modelOptionsFace(ctx: Context): ModelOptionsFace {
  let snapshot = EMPTY
  let pending: number | undefined
  const listeners = new Set<() => void>()

  const publish = (next: ModelOptionsSnapshot): void => {
    snapshot = next
    for (const listener of listeners) listener()
  }

  const cancel = (): void => {
    if (pending === undefined) return
    window.clearTimeout(pending)
    pending = undefined
  }

  const load = (): void => {
    if (pending !== undefined || listeners.size === 0) return
    const remote = ctx.get('remote') as CatalogRemote | undefined
    if (remote?.session?.modelCatalog === undefined) {
      publish({ status: 'error', options: [] })
      return
    }
    const settle = (state: ModelOptionsSnapshot): void => {
      if (pending !== timer) return
      cancel()
      publish(state)
    }
    const failure: ModelOptionsSnapshot = { status: 'error', options: [] }
    const timer = window.setTimeout(() => settle(failure), LOAD_TIMEOUT_MS)
    pending = timer
    publish({ status: 'loading', options: [] })
    void Promise.resolve().then(() => remote.session.modelCatalog()).then((result) => {
      if (!result.ok) return failure
      const options = result.value.groups.flatMap(group => group.models.map(model => ({
        provider: group.id, model: model.id, name: model.name, efforts: model.reasoning?.efforts ?? [],
      })))
      const status = result.value.failures.length === 0 ? 'ready' : options.length === 0 ? 'error' : 'partial'
      return { status, options } satisfies ModelOptionsSnapshot
    }).then(settle, () => settle(failure))
  }

  const refresh = (): void => {
    cancel()
    snapshot = EMPTY
    load()
  }

  const remote = ctx.get('remote') as CatalogRemote | undefined
  const events = ['llm/adapters-updated', 'llm/models-updated', 'settings/document-updated',
    'credentials/record-updated', 'credentials/reference-updated']
  ctx.effect(() => {
    const disposers = remote === undefined ? [] : events.map(event => remote.$on(event, refresh))
    const disconnect = ctx.on?.('connection/reset', refresh)
    return () => {
      disconnect?.()
      for (const dispose of disposers) dispose()
      cancel()
      listeners.clear()
    }
  }, 'app-prompt: model catalog')

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      if (snapshot.status === 'idle') load()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) refresh()
      }
    },
  }
}
