import type { Optimization } from '../../contracts/optimization.js'
import { resolveSystemPrompt } from './rewrite.js'
import { resolveSuggestPrompt } from './suggest.js'

export type RouteConfig = Omit<Optimization, 'provider' | 'model' | 'reasoningEffort'>

export function currentConfig(config: Optimization): RouteConfig {
  const maxSuggestChars = config.maxSuggestChars
  return {
    maxInputChars: config.maxInputChars,
    maxOutputTokens: config.maxOutputTokens,
    temperature: config.temperature,
    timeoutMs: config.timeoutMs,
    includeHistory: config.includeHistory,
    historyMessages: config.historyMessages,
    historyMessageChars: config.historyMessageChars,
    systemPrompt: resolveSystemPrompt(config.systemPrompt),
    suggestPrompt: resolveSuggestPrompt(config.suggestPrompt, maxSuggestChars),
    maxSuggestChars,
    hoverSuggest: config.hoverSuggest,
    hoverDelayMs: config.hoverDelayMs,
    enhanceOnTab: config.enhanceOnTab,
  }
}
