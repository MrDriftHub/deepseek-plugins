import type { PromptStore } from '../../contracts/persistence.js'
import { optimization, optimizationDefaults } from '../../contracts/optimization.js'
import { openSettings } from '../settings.js'

export function optimizationSettings(store: PromptStore) {
  return openSettings(store, optimizationDefaults, optimization)
}
export type OptimizationSettings = Awaited<ReturnType<typeof optimizationSettings>>
