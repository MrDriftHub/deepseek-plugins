export const optimizationDefaults = {
  provider: '', model: '', reasoningEffort: '', systemPrompt: '', suggestPrompt: '',
  includeHistory: true, historyMessages: 12, historyMessageChars: 1600,
  maxInputChars: 12000, maxOutputTokens: 2048, temperature: 0.2, timeoutMs: 60000,
  maxSuggestChars: 200, hoverSuggest: true, hoverDelayMs: 2500, enhanceOnTab: true,
}
export type Optimization = typeof optimizationDefaults

export const limits: Record<string, [number, number]> = {
  historyMessages: [0, 20], historyMessageChars: [100, 4000], maxInputChars: [100, 100000],
  maxOutputTokens: [128, 8192], temperature: [0, 2], timeoutMs: [1000, 120000],
  maxSuggestChars: [20, 500], hoverDelayMs: [500, 30000],
}

function invalid(): never {
  throw new Error('Invalid optimization settings')
}

export function optimization(input: unknown): Optimization {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid()
  const value = input as Record<string, unknown>
  if (Object.keys(value).length !== Object.keys(optimizationDefaults).length) invalid()
  for (const [key, example] of Object.entries(optimizationDefaults)) {
    const field = value[key]
    if (!Object.hasOwn(value, key) || typeof field !== typeof example) invalid()
    if (typeof field === 'number') {
      const [min, max] = limits[key]
      if (!Number.isFinite(field) || field < min || field > max || (key !== 'temperature' && !Number.isInteger(field))) invalid()
    }
    if (typeof field === 'string' && (field.includes('\0') || field.length > (key.endsWith('Prompt') ? 32000 : 512))) invalid()
  }
  const config = value as Optimization
  if (!!config.provider.trim() !== !!config.model.trim()) invalid()
  return config
}
