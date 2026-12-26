/** Local Ollama routes are native pi-ai profiles with automatically detected per-model capabilities. */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { LlmError, ReasoningEffortId, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { object, type SecretReader, type Values } from '../../contracts/configuration.js'
import { endpoint } from './model-provider-catalog.js'
import { readListing } from './endpoint-models.js'
import { failure, type ModelConfiguration } from '../configuration/types.js'

const api = 'openai-completions'
const fallbackWindow = 4096
const defaultBaseURL = existsSync('/.dockerenv') ? 'http://host.docker.internal:11434/v1' : 'http://127.0.0.1:11434/v1'

interface OllamaModel {
  id: string
  kind: 'chat' | 'embedding' | 'unknown'
  tools: boolean
  thinking: boolean
  contextWindow?: number
}

function rootURL(url: string): string {
  const base = new URL(endpoint(url))
  base.pathname = base.pathname.replace(/\/v1$/, '')
  return base.href.replace(/\/+$/, '')
}

// A custom gateway could already have claimed "ollama". Retain its key and
// credentials, and keep any chosen alternate stable across saves and restarts.
export function ollamaRoute(sections: ModelConfiguration['sections']): string {
  const providers = sections['llm-pi-ai']?.providers
  if (!object(providers)) return 'ollama'
  for (const [id, profile] of Object.entries(providers)) {
    if (/^ollama(?:-local(?:-\d+)?)?$/.test(id) && object(profile) && profile.api === api
      && profile.apiKeyEnv === undefined && Array.isArray(profile.models)
      && (profile.models.some(model => object(model) && typeof model.tools === 'boolean')
        || (!profile.models.length && profile.displayName === 'Ollama'))) return id
  }
  if (!Object.hasOwn(providers, 'ollama')) return 'ollama'
  let key = 'ollama-local'
  for (let n = 2; Object.hasOwn(providers, key); n++) key = 'ollama-local-' + n
  return key
}

export function ollamaDirectory(provider: string) {
  return {
    provider, displayName: 'Ollama', settingsNs: 'llm-pi-ai', settingsPath: ['providers', provider],
    declared: false, setupOllama: true, setupProtocol: api, defaultBaseURL,
  }
}

function contextOf(details: Record<string, unknown>): number | undefined {
  // An explicit Modelfile limit is more useful than the architecture maximum.
  const parameters = typeof details.parameters === 'string' ? details.parameters : ''
  const configured = Number(/^\s*num_ctx\s+(\d+)\s*$/im.exec(parameters)?.[1])
  if (Number.isSafeInteger(configured) && configured > 1) return configured
  const info = details.model_info
  if (!object(info)) return
  const architecture = info['general.architecture']
  const context = (typeof architecture === 'string' ? info[architecture + '.context_length'] : undefined)
    ?? Object.entries(info).find(([key]) => key.endsWith('.context_length'))?.[1]
  return typeof context === 'number' && Number.isSafeInteger(context) && context > 1 ? context : undefined
}

async function readOllama(root: string, signal: AbortSignal, id?: string): Promise<Record<string, unknown>> {
  try {
    const response = await fetch(root + (id ? '/api/show' : '/api/tags'), {
      ...(id ? { method: 'POST', body: JSON.stringify({ model: id }), headers: { 'content-type': 'application/json' } } : {}),
      redirect: 'error', signal,
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw failure('OLLAMA_UNAVAILABLE')
    }
    const data = await readListing(response)
    if (object(data)) return data
  } catch { signal.throwIfAborted() }
  throw failure('OLLAMA_UNAVAILABLE')
}

async function inspectModels(baseURL: string, ids: string[], signal: AbortSignal, requireAll = false): Promise<OllamaModel[]> {
  const root = rootURL(baseURL)
  const rows: OllamaModel[] = ids.map(id => ({ id, kind: 'unknown', tools: false, thinking: false }))
  let next = 0
  // Avoid starting an unbounded number of metadata requests on a large installation.
  async function worker() {
    while (next < rows.length) {
      signal.throwIfAborted()
      const row = rows[next++]!
      let data
      try { data = await readOllama(root, signal, row.id) }
      catch (error) {
        signal.throwIfAborted()
        if (requireAll) throw error
        continue
      }
      const capabilities = Array.isArray(data.capabilities) ? data.capabilities : []
      // Some Ollama versions report completion even for encoder-only BERT
      // rerankers. Use model metadata, never a substring of the user's alias.
      const architecture = object(data.model_info) ? data.model_info['general.architecture'] : undefined
      const family = object(data.details) ? data.details.family : undefined
      const encoder = /^(?:bert|nomic-bert|jina-bert|roberta|xlm-roberta)$/i.test(String(architecture ?? family))
      const generative = capabilities.includes('completion') && !encoder && !capabilities.includes('rerank') && !capabilities.includes('reranking')
      row.kind = generative ? 'chat' : capabilities.includes('embedding') ? 'embedding' : 'unknown'
      if (row.kind !== 'chat') continue
      row.tools = capabilities.includes('tools')
      const levels = object(data.thinking) && Array.isArray(data.thinking.values) ? data.thinking.values : undefined
      row.thinking = levels ? levels.some(level => level === true || typeof level === 'string') : capabilities.includes('thinking')
      row.contextWindow = contextOf(data) ?? fallbackWindow
    }
  }
  await Promise.all(Array.from({ length: Math.min(ids.length, 4) }, worker))
  return rows
}

async function withDeadline<T>(signal: AbortSignal, read: (task: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const task = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(15_000)])
  try { return await read(task) }
  catch (error) {
    signal.throwIfAborted()
    throw task.aborted ? failure('OLLAMA_UNAVAILABLE') : error
  } finally { controller.abort() }
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && !!id.trim() && id.length <= 256 && !/[\r\n\0]/.test(id)
}

export async function discoverOllama(baseURL = defaultBaseURL, signal: AbortSignal): Promise<OllamaModel[]> {
  return withDeadline(signal, async task => {
    const data = await readOllama(rootURL(baseURL), task)
    if (!Array.isArray(data.models)) throw failure('MODEL_LISTING_INVALID')
    const ids = new Set<string>()
    for (const item of data.models) {
      if (!object(item)) continue
      const id = item.model || item.name
      if (validId(id)) ids.add(id)
    }
    return inspectModels(baseURL, [...ids], task)
  })
}

/** Verify membership and capabilities without loading every installed model into memory. */
export async function validateOllama(profile: Values, signal: AbortSignal): Promise<void> {
  if (!Array.isArray(profile.models) || !profile.models.length || typeof profile.baseURL !== 'string') throw failure('OLLAMA_CHAT_REQUIRED')
  const ids = profile.models.map(row => {
    if (!object(row) || !validId(row.id) || typeof row.tools !== 'boolean') throw failure('OLLAMA_CHAT_REQUIRED')
    return row.id
  })
  const baseURL = profile.baseURL
  const details = await withDeadline(signal, task => inspectModels(baseURL, ids, task, true))
  for (const [index, row] of profile.models.entries()) {
    const detected = details[index]!
    if (!object(row) || detected.kind !== 'chat') throw failure('OLLAMA_CHAT_REQUIRED')
    if (row.tools && !detected.tools) throw failure('OLLAMA_TOOLS_UNSUPPORTED')
    if ((row.thinking || row.reasoningEfforts) && !detected.thinking) throw failure('OLLAMA_THINKING_UNSUPPORTED')
    const win = row.contextWindow ?? fallbackWindow
    if (typeof win !== 'number' || !Number.isSafeInteger(win) || win <= 1
      || typeof row.maxTokens === 'number' && (!Number.isSafeInteger(row.maxTokens) || row.maxTokens <= 0 || row.maxTokens >= win)) {
      throw failure('OLLAMA_CONTEXT_INVALID')
    }
  }
}

interface Policy { tools: boolean; enabled: boolean }
export function ollamaPolicies(sections: ModelConfiguration['sections']) {
  const provider = ollamaRoute(sections)
  const profiles = sections['llm-pi-ai']?.providers
  const profile = object(profiles) ? profiles[provider] : undefined
  const policies = new Map<string, Policy>()
  if (object(profile) && Array.isArray(profile.models)) {
    for (const row of profile.models) {
      if (object(row) && validId(row.id)) policies.set(row.id, { tools: row.tools === true, enabled: !!row.reasoningEfforts })
    }
  }
  return (route: string, id: string) => route === provider ? policies.get(id) : undefined
}

/** Only the detached runtime copy gains the SDK's non-secret placeholder.
 * It never appears in the settings document, credential store or discovery traffic. */
export function prepareOllama(sections: ModelConfiguration['sections'], reader: SecretReader): SecretReader {
  const profiles = sections['llm-pi-ai']?.providers
  if (!object(profiles)) return reader
  const profile = profiles[ollamaRoute(sections)]
  if (!object(profile) || !Array.isArray(profile.models)) return reader
  if (typeof profile.baseURL !== 'string') throw failure('MODEL_URL_INVALID')
  profile.baseURL = rootURL(profile.baseURL) + '/v1'
  profile.defaultContextWindow = fallbackWindow
  profile.compat = { supportsReasoningEffort: true, supportsDeveloperRole: false, supportsStore: false, maxTokensField: 'max_tokens' }
  for (const row of profile.models) {
    if (!object(row)) throw failure()
    // Plain non-thinking models receive no reasoning field. An explicitly
    // disabled thinking model needs "none" to suppress the server default.
    row.reasoningEfforts = row.thinking || row.reasoningEfforts ? { off: 'none', medium: 'medium' } : false
    delete row.thinking
    delete row.tools
  }
  const reference = 'OLLAMA_' + randomUUID().replaceAll('-', '').toUpperCase()
  profile.apiKeyEnv = reference
  return { resolveSecret: async ref => ref === reference ? 'ollama' : reader.resolveSecret(ref) }
}

export function modelPolicy(model: LlmResolvedModelInfo, policy?: Policy): LlmResolvedModelInfo {
  if (!policy || !model.reasoning) return model
  const { reasoning, ...rest } = model
  return policy.enabled ? { ...rest, reasoning: { ...reasoning, defaultEffort: ReasoningEffortId('medium') } } : rest
}

export function applyPolicy(options: GenerateOptions, policy?: Policy): GenerateOptions {
  if (!policy) return options
  const result = { ...options }
  if (!policy.tools) {
    delete result.tools
    delete result.toolHistory
  }
  if (!policy.enabled) delete result.reasoningEffort
  else result.reasoningEffort ??= ReasoningEffortId('medium')
  return result
}

export function enforceTools(source: AsyncIterable<StreamChunk>, policy?: Policy): AsyncIterable<StreamChunk> {
  if (!policy || policy.tools) return source
  return (async function* () {
    for await (const chunk of source) {
      if (chunk.type === 'tool-call-delta' || chunk.type === 'block-start' && chunk.blockType === 'tool-call'
        || chunk.type === 'block-end' && chunk.block.type === 'tool-call' || chunk.type === 'finish' && chunk.reason.kind === 'tool-calls') {
        throw new LlmError('Tool calls are disabled for this model', 'UNSUPPORTED_OPTION')
      }
      yield chunk
    }
  })()
}
