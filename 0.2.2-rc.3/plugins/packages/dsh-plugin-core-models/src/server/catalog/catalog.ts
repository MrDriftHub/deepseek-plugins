import { object, type Values } from '../../contracts/configuration.js'
import { DEEPSEEK_PROVIDER } from '../../contracts/identity.js'
import type { CatalogGroup } from '../../contracts/catalog.js'
import { effective, failure, only, parseConfiguration, type ModelConfiguration } from '../configuration/types.js'

export function emptyCatalog(profile: unknown): boolean {
  return object(profile) && Array.isArray(profile.models) && profile.models.length === 0
}

/** A saved empty list retains the editor and credential, but must never
 * fall back to an installed pi-ai catalog or register a broken gateway. */
export function omitEmptyRoutes(sections: ModelConfiguration['sections']): void {
  if (emptyCatalog(sections['llm-deepseek'])) delete sections['llm-deepseek']
  const providers = sections['llm-pi-ai']?.providers
  if (!object(providers)) return
  for (const [id, profile] of Object.entries(providers)) {
    if (emptyCatalog(profile)) delete providers[id]
  }
  if (!Object.keys(providers).length) delete sections['llm-pi-ai']
}

/** Construct the change on the Host from the current published catalog.
 * Never accept replacement rows, keys, or endpoint settings from this action. */
export function removeModel(current: ModelConfiguration, groups: CatalogGroup[], input: unknown): ModelConfiguration {
  const { provider, id } = only(input, ['provider', 'id'])
  const group = groups.find(entry => entry.provider === provider)
  if (!group || typeof provider !== 'string' || typeof id !== 'string'
    || !group.models.some(model => model.id === id)) throw failure('MODEL_NOT_LISTED')

  const next = structuredClone(current)
  const direct = provider === DEEPSEEK_PROVIDER
  const providers = next.sections['llm-pi-ai']?.providers
  const profile = direct ? next.sections['llm-deepseek']
    : object(providers) && Object.hasOwn(providers, provider) ? providers[provider] : undefined
  if (!object(profile)) throw failure('MODEL_NOT_LISTED')

  // Preserve the entire saved row (including capacity, tools, reasoning and
  // custom metadata). Only materialize inherited entries on the first edit.
  const configured = Array.isArray(profile.models) ? profile.models : []
  if (configured.some(row => object(row) && row.id === id)) {
    // The adapter may temporarily omit another configured model.
    profile.models = configured.filter(row => !object(row) || row.id !== id)
    if (object(profile.modelOverrides)) delete profile.modelOverrides[id]
    return parseConfiguration(next)
  }
  const defaults = direct ? effective('llm-deepseek', {}).models : []
  const overrides = object(profile.modelOverrides) ? profile.modelOverrides : {}
  const rows = new Map<string, Values>()
  for (const row of [...(Array.isArray(defaults) ? defaults : []), ...configured]) {
    if (object(row) && typeof row.id === 'string') rows.set(row.id, row as Values)
  }
  profile.models = group.models.filter(model => model.id !== id).map(model => {
    const saved = rows.get(model.id)
    if (saved) return saved
    if (direct) return { id: model.id, name: model.name }
    const override = overrides[model.id]
    return { ...(object(override) ? override : {}), id: model.id }
  })
  if (!direct) delete profile.modelOverrides
  return parseConfiguration(next)
}
