import { exchange, jsonChange } from './request'
import { optimization, type Optimization } from '../../contracts/optimization'

const listeners = new Set<() => void>()
export function onOptimizationSaved(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export async function loadOptimization(signal: AbortSignal, changes?: Partial<Optimization>) {
  const result = await exchange('/settings', changes ? jsonChange('POST', changes, signal) : { signal })
  const value = optimization(result.value)
  if (changes) for (const refresh of listeners) refresh()
  return {
    value,
    defaultSystemPrompt: String(result.defaultSystemPrompt ?? ''),
    defaultSuggestPrompt: String(result.defaultSuggestPrompt ?? ''),
  }
}
