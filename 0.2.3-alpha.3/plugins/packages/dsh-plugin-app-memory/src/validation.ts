import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { maxPromptLength, preview, routeKey, type ModelInfo, type Settings } from './settings.ts'

const id = z.string().min(1).refine(value => !!value.trim() && !value.includes('\0'))
const ratio = z.number().positive().max(1)
const count = z.int().nonnegative()
const schema = z.strictObject({
  prompt: z.string().max(maxPromptLength).refine(value => !value.includes('\0')),
  policies: z.array(z.strictObject({
    provider: id, model: id, auto: z.boolean(), thresholdRatio: ratio,
    headroomTokens: count.optional(), retainRatio: ratio.optional(), retainTokens: count.optional(),
    summarizationProvider: id.optional(), summarizationModel: id.optional(),
    maxTokens: z.int().positive().optional(), compactionRetries: count, maxOverflowRetries: count,
  })),
})

export function parseSettings(value: unknown, models?: ModelInfo[], previous?: Settings): Settings {
  const settings = schema.parse(value)
  if (!settings.prompt.trim()) settings.prompt = ''
  const keys = new Set<string>()
  const catalog = new Map(models?.map(entry => [routeKey(entry), entry]))
  const prior = new Map(previous?.policies.map(policy => [routeKey(policy), policy]))
  for (const policy of settings.policies) {
    const key = routeKey(policy)
    const { summarizationProvider: provider, summarizationModel: model } = policy
    if (keys.has(key) || (provider === undefined) !== (model === undefined)
      || (policy.retainRatio === undefined) === (policy.retainTokens === undefined)
      || (policy.retainRatio !== undefined && policy.retainRatio >= policy.thresholdRatio)
      || (policy.headroomTokens === 0 && !policy.maxTokens)) throw new Error('Invalid compaction policy')
    keys.add(key)
    // A temporarily offline provider must not block editing the global prompt.
    if (!models || isDeepStrictEqual(prior.get(key), policy)) continue
    const source = catalog.get(key)
    const summary = provider && model ? catalog.get(routeKey({provider, model})) : source
    if (!source || Object.keys(preview(policy, source, summary).errors).length) throw new Error('Invalid model budget')
  }
  return settings
}
