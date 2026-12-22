import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** The caller supplies no props. Configuration and credentials stay inside RAG. */
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    'rag.settings': { scope: 'root' }
  }
}

export function observeSettings(active: Context) {
  // A missing settings provider never blocks evaluation. Only the slot name crosses this boundary.
  let slot: 'rag.settings' | undefined
  const listeners = new Set<() => void>()
  const settings = {
    subscribe(update: () => void) {
      listeners.add(update)
      return () => { listeners.delete(update) }
    },
    current: () => slot,
  }
  active.inject(['rag.settings.state'], scope => {
    const state = scope.get('rag.settings.state') as { readonly slot: 'rag.settings' }
    scope.effect(() => {
      slot = state.slot
      for (const update of listeners) update()
      return () => {
        slot = undefined
        for (const update of listeners) update()
      }
    }, 'ui-rag-eval: observe RAG settings availability')
  })
  return settings
}
