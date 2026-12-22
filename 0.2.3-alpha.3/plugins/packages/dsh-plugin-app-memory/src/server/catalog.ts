import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import type { ModelInfo } from '../settings.ts'

/** Keep the adapter's order. Only publish route names and resolved request budgets. */
export async function modelCatalog(llm: LlmRuntime, signal: AbortSignal): Promise<ModelInfo[]> {
  const groups = await Promise.all(llm.listProviders().map(async ({ id: provider, name: providerName }) => {
    // A temporarily unavailable provider must not hide the other routes or the global prompt.
    const models = await llm.listModels(provider).catch(() => [])
    const result: ModelInfo[] = []
    for (const { id: model, name } of models) {
      signal.throwIfAborted()
      const info = await llm.resolveModelInfo(provider, model, signal).catch(() => undefined)
      result.push({
        provider, providerName, model, name,
        contextWindow: info?.context?.contextWindow,
        maxTokens: info?.defaultMaxTokens,
      })
    }
    return result
  }))
  return groups.flat()
}
