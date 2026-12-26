import type { LlmAdapter } from '@deepseek-ai/dsh-llm'
import { object } from '../../contracts/configuration.js'
import { DEEPSEEK_PROVIDER } from '../../contracts/identity.js'
import { deepSeekOptions, effective, type ModelConfiguration } from '../configuration/types.js'
import { providerModels, setupProviderBaseURL } from './model-provider-catalog.js'
import { ollamaRoute } from './ollama.js'

/** List only displayable route metadata. No inference, endpoint probes or credential fields. */
export function detailsForProvider(
  sections: ModelConfiguration['sections'], provider: string, adapter: LlmAdapter, signal?: AbortSignal,
) {
  const direct = provider === DEEPSEEK_PROVIDER
  const profiles = sections['llm-pi-ai']?.providers
  const profile = object(profiles) ? profiles[provider] : undefined
  const configured = object(profile) && typeof profile.baseURL === 'string' ? profile.baseURL : undefined
  const base = direct ? deepSeekOptions(sections['llm-deepseek'] ?? {}).baseURL
    : configured && provider === ollamaRoute(sections) ? configured.replace(/(?:\/v1)?\/*$/, '') + '/v1' : configured
  const catalog = new Map(providerModels(provider).map(model => [String(model.id), model]))
  const fallback = direct ? undefined : setupProviderBaseURL(provider)
  const defaultMax = !direct && sections['llm-pi-ai'] ? effective('llm-pi-ai', sections['llm-pi-ai']).defaultMaxTokens : undefined
  return async (id: string) => {
    signal?.throwIfAborted()
    const installed = catalog.get(id)
    const baseURL = base ?? installed?.baseUrl ?? fallback
    // An unavailable model must remain editable and removable.
    const resolved = await adapter.resolveModel(provider, id, signal).catch(() => undefined)
    const contextWindow = resolved?.context?.contextWindow ?? installed?.contextWindow
    const maxTokens = resolved?.defaultMaxTokens ?? installed?.maxTokens ?? defaultMax
    return {
      ...(baseURL ? { baseURL } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(typeof maxTokens === 'number' ? { maxTokens } : {}),
    }
  }
}
