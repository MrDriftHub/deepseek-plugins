/** Short-lived official LLM compositions for metadata, validation, discovery and actual probes. */
import { isDeepStrictEqual } from 'node:util'
import { emptyCatalog, omitEmptyRoutes } from '../catalog/catalog.js'
import { DEEPSEEK_PROVIDER } from '../../contracts/identity.js'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { BlockAssembler, ReasoningEffortId, type GenerateOptions, type LlmModelDiscoveryRequest, type RequestUserInput, type StreamChunk, type TextBlock } from '@deepseek-ai/dsh-llm'
import * as DeepSeek from '@deepseek-ai/dsh-llm-deepseek-api-key'
import DeepSeekAuth from '@deepseek-ai/dsh-deepseek-auth'
import * as PiAi from '@deepseek-ai/dsh-llm-pi-ai'
import { CredentialProvider, type CredentialRef, type ResolvedCredential, type CredentialInfo, type CredentialKey, type CredentialRecord, type CredentialRecordInfo, type CredentialRecordEntry } from '@deepseek-ai/dsh-credentials'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { ConfigurationError, object, values, type SecretReader, type Values } from '../../contracts/configuration.js'
import { deepSeekOptions, effective, failure, formSchema, materializedSections, namespaces, only, parseInput, symbolicReferences, type ModelConfiguration } from './types.js'
import { endpoint, providerModels, setupProviderBaseURL, setupProviderProtocol } from '../catalog/model-provider-catalog.js'
import { discoverEndpointModels } from '../catalog/endpoint-models.js'
import { applyPolicy, discoverOllama, ollamaDirectory, ollamaPolicies, ollamaRoute, prepareOllama, validateOllama } from '../catalog/ollama.js'

/** No writes, OAuth grants, or process-environment fallback in a setup operation. */
class ReadCredentials extends CredentialProvider {
  constructor(ctx: Context, private readonly reader: SecretReader) { super(ctx) }
  async resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined> { const value = await this.reader.resolveSecret(ref); return value ? { value, source: 'file' } : undefined }
  async describe(ref: CredentialRef): Promise<CredentialInfo> { return { configured: !!await this.reader.resolveSecret(ref), writable: false } }
  async set(): Promise<void> { throw failure('MODEL_CREDENTIAL_READ_ONLY') }
  async unset(): Promise<void> { throw failure('MODEL_CREDENTIAL_READ_ONLY') }
  async readRecord(): Promise<CredentialRecord | undefined> { return undefined }
  async describeRecord(): Promise<CredentialRecordInfo> { return { configured: false, writable: false } }
  async listRecords(): Promise<readonly CredentialRecordEntry[]> { return [] }
  async modifyRecord(_key: CredentialKey, _mutate: (record: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>): Promise<CredentialRecord | undefined> { throw failure('MODEL_CREDENTIAL_READ_ONLY') }
  async deleteRecord(): Promise<void> { throw failure('MODEL_CREDENTIAL_READ_ONLY') }
}
export async function mountOfficialModels(ctx: Context, configuration: ModelConfiguration, reader: SecretReader, options: { catalog?: boolean; strict?: boolean } = {}): Promise<void> {
  ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
  const sections = materializedSections(configuration)
  if (!options.catalog) omitEmptyRoutes(sections)
  new ReadCredentials(ctx, prepareOllama(sections, reader))
  if (ctx.get('llm') === undefined) await ctx.plugin(LlmRuntime).await()
  if (sections['llm-deepseek'] || options.catalog) {
    await ctx.plugin(DeepSeekAuth).await()
    await ctx.plugin(DeepSeek, sections['llm-deepseek']).await()
  }
  if (sections['llm-pi-ai'] || options.catalog) {
    await ctx.plugin(PiAi, sections['llm-pi-ai']).await()
  }
  const llm = ctx.get('llm')
  if (!llm) throw failure('MODEL_RUNTIME_UNAVAILABLE')
  if (options.strict !== false && llm.listConfigurableProviders().some(entry => entry.error)) throw failure()
}

export async function withOfficialModels<T>(configuration: ModelConfiguration, reader: SecretReader, action: (ctx: Context) => Promise<T>, options: { catalog?: boolean; strict?: boolean } = {}): Promise<T> {
  const ctx = new Context()
  try {
    await mountOfficialModels(ctx, configuration, reader, options)
    return await action(ctx)
  } catch (error) {
    if (error instanceof Error && error.name === 'ConfigurationError') throw error
    throw failure('MODEL_OPERATION_FAILED')
  } finally { await ctx.fiber.dispose() }
}

export type PromptRequest = Readonly<Pick<GenerateOptions, 'provider' | 'model' | 'system' | 'temperature' | 'maxTokens'>> & {
  readonly messages: readonly (Pick<RequestUserInput, 'role'> & { readonly content: readonly TextBlock[] })[]
  readonly reasoningEffort?: string
  readonly signal: AbortSignal
}

/** A text-only call against one saved central route, with no session history or tools. */
export async function* streamConfiguredPrompt(configuration: ModelConfiguration, reader: SecretReader, request: PromptRequest): AsyncGenerator<StreamChunk> {
  const { provider, model, reasoningEffort, system, maxTokens, temperature, signal } = request
  signal.throwIfAborted()
  if (!Object.keys(configuration.sections).length) throw failure('MODEL_CONFIGURATION_REQUIRED')
  const ctx = new Context()
  try {
    try {
      await mountOfficialModels(ctx, configuration, reader)
      signal.throwIfAborted()
      if (!ctx.llm.listProviders().some(entry => entry.id === provider)
        || !(await ctx.llm.listModels(provider)).some(entry => entry.id === model)) throw failure('MODEL_ROUTE_UNAVAILABLE')
      signal.throwIfAborted()
      const messages = request.messages.map(message => ({ role: message.role, content: message.content.map(({ text }) => ({ type: 'text' as const, text })) }))
      const policy = ollamaPolicies(configuration.sections)(provider, model)
      for await (const chunk of ctx.llm.stream(applyPolicy({ provider, model, messages, system, maxTokens, temperature, signal,
        ...(reasoningEffort ? { reasoningEffort: ReasoningEffortId(reasoningEffort) } : {}) }, policy))) {
        signal.throwIfAborted()
        if (chunk.type === 'text-delta') yield chunk
        if (chunk.type === 'finish') {
          if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') throw failure('MODEL_GENERATION_FAILED')
          yield { type: 'finish', reason: chunk.reason }
          return
        }
      }
      signal.throwIfAborted()
      throw failure('MODEL_GENERATION_FAILED')
    } finally { await ctx.fiber.dispose() }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof ConfigurationError) throw error
    throw failure('MODEL_GENERATION_FAILED')
  }
}

export async function validateConfiguration(configuration: ModelConfiguration): Promise<void> {
  await withOfficialModels(configuration, { resolveSecret: async () => { throw failure('MODEL_VALIDATION_READ_CREDENTIAL') } }, async () => {})
}
export async function describeModels(configuration: ModelConfiguration, reader: SecretReader): Promise<Values> {
  return withOfficialModels(configuration, reader, async ctx => {
    const credentials: Record<string, { configured: boolean; writable: boolean }> = {}
    for (const ref of symbolicReferences(configuration.sections)) credentials[ref] = { configured: Object.hasOwn(configuration.credentialRefs, ref), writable: true }
    const views = namespaces.map(ns => ({ ns, schema: formSchema(ns), value: effective(ns, configuration.sections[ns] ?? {}), base: effective(ns, {}), user: configuration.sections[ns] ?? {}, autoGenerate: false, applies: 'live', secrets: [], revision: 0 }))
    const ollama = ollamaDirectory(ollamaRoute(configuration.sections))
    const others = ctx.llm.listConfigurableProviders().filter(entry => entry.provider !== 'deepseek-account' && entry.provider !== ollama.provider)
      .map(entry => entry.provider === DEEPSEEK_PROVIDER
        ? { ...entry, settingsNs: 'llm-deepseek', defaultBaseURL: entry.defaultBaseURL ?? deepSeekOptions(configuration.sections['llm-deepseek'] ?? {}).baseURL }
        : { ...entry, setupProtocol: setupProviderProtocol(entry.provider), defaultBaseURL: setupProviderBaseURL(entry.provider) ?? entry.defaultBaseURL,
          setupProtocolMixed: new Set(providerModels(entry.provider).map(model => model.api)).size > 1 })
    const profiles = configuration.sections['llm-pi-ai']?.providers
    const configurableProviders = [...others.map(entry => entry.error && object(profiles) && emptyCatalog(profiles[entry.provider])
      ? { ...entry, error: undefined } : entry), ollama]
    return values(JSON.parse(JSON.stringify({ providers: ctx.llm.listProviders().filter(entry => entry.id !== 'deepseek-account'), configurableProviders, namespaces: views, credentials })))
  }, { catalog: true, strict: false })
}
function discoveryProfile(configuration: ModelConfiguration, settingsNs: string, provider?: string) {
  if (settingsNs === 'llm-deepseek') {
    const resolved = deepSeekOptions(configuration.sections['llm-deepseek'] ?? {})
    return { reference: resolved.apiKeyEnv, baseURL: resolved.baseURL, api: 'anthropic-messages' }
  }
  const profiles = configuration.sections['llm-pi-ai']?.providers
  const profile = provider && object(profiles) && Object.hasOwn(profiles, provider) ? profiles[provider] : undefined
  return {
    reference: object(profile) && typeof profile.apiKeyEnv === 'string' ? profile.apiKeyEnv : undefined,
    baseURL: object(profile) && typeof profile.baseURL === 'string' ? profile.baseURL : provider ? setupProviderBaseURL(provider) : undefined,
    api: object(profile) && typeof profile.api === 'string' ? profile.api : provider ? setupProviderProtocol(provider) : undefined,
  }
}
export async function discoverModels(
  configuration: ModelConfiguration,
  reader: SecretReader,
  input: unknown,
  signal: AbortSignal,
  credentials?: { previous?: ModelConfiguration; ephemeralRefs: ReadonlySet<string> },
): Promise<Values> {
  const raw = only(input, ['settingsNs', 'request', 'preferEndpoint']), request = only(raw.request, ['provider', 'baseURL', 'api', 'apiKey'])
  const parsed: LlmModelDiscoveryRequest = {}
  for (const key of ['provider', 'baseURL', 'api', 'apiKey'] as const) {
    if (request[key] !== undefined) { if (typeof request[key] !== 'string' || /[\r\n\0]/.test(request[key]) || request[key].length > 65536) throw failure(); parsed[key] = request[key] }
  }
  if (raw.preferEndpoint === true) {
    const ns = raw.settingsNs
    if (ns !== 'llm-deepseek' && ns !== 'llm-pi-ai') throw failure('MODEL_DISCOVERY_UNSUPPORTED')
    const profile = discoveryProfile(configuration, ns, parsed.provider)
    const base = parsed.baseURL?.trim() || profile.baseURL
    // Local Ollama lists through its own metadata API, even before a
    // profile exists. It must never resolve another route's saved key.
    if (ns === 'llm-pi-ai' && parsed.provider === ollamaRoute(configuration.sections)) {
      return values({ models: await discoverOllama(base, signal) })
    }
    if (!base) throw failure('MODEL_URL_INVALID')
    const url = new URL(endpoint(base))
    let key = parsed.apiKey?.trim()
    if (!key && profile.reference) {
      const ref = configuration.credentialRefs[profile.reference]
      const previous = credentials?.previous
      const saved = previous?.sections[ns] ? discoveryProfile(previous, ns, parsed.provider) : undefined
      const trusted = saved !== undefined && saved.reference === profile.reference && saved.baseURL && !saved.baseURL.includes('{')
        && previous?.credentialRefs[profile.reference] === ref && new URL(endpoint(saved.baseURL)).origin === url.origin
      // A draft may change the endpoint. Only a newly entered key can follow it
      // to another origin; persisted keys follow the saved provider profile.
      if (ref && (trusted || credentials?.ephemeralRefs.has(profile.reference))) key = await reader.resolveSecret(ref)
    }
    if (!key) throw failure('MODEL_KEY_REQUIRED')
    const api = ns === 'llm-deepseek' ? profile.api : parsed.api ?? profile.api
    return values({ models: await discoverEndpointModels(url, api, key, signal, ns === 'llm-deepseek') })
  }
  if (raw.settingsNs !== 'llm-pi-ai') throw failure('MODEL_DISCOVERY_UNSUPPORTED')
  return withOfficialModels(configuration, reader, async ctx => ({ models: JSON.parse(JSON.stringify(await ctx.llm.discoverModels('llm-pi-ai', parsed, signal))) }), { catalog: true, strict: false })
}
export function configuredRoutes(configuration: ModelConfiguration): Map<string, Values> {
  const routes = new Map<string, Values>()
  const deepSeek = configuration.sections['llm-deepseek']
  if (deepSeek) routes.set(DEEPSEEK_PROVIDER, { ...deepSeek, apiKeyEnv: deepSeekOptions(deepSeek).apiKeyEnv })
  const profiles = configuration.sections['llm-pi-ai']?.providers
  if (object(profiles)) for (const [id, profile] of Object.entries(profiles)) routes.set(id, values(profile))
  return routes
}

/** Probe changed provider routes through the same adapter used for generation. */
export async function probeModels(configuration: ModelConfiguration, reader: SecretReader, signal: AbortSignal, previous?: ModelConfiguration): Promise<void> {
  const routes = configuredRoutes(configuration)
  if (!routes.size) throw failure('MODEL_CONFIGURATION_REQUIRED')
  const prior = previous && configuredRoutes(previous)
  // Reject ambiguous writes from stale editors before a key can be sent
  // to both the Messages and OpenAI endpoints. Existing keys stay readable.
  const direct = routes.get(DEEPSEEK_PROVIDER)
  const openai = routes.get('deepseek')
  if (direct && openai && !emptyCatalog(direct) && !emptyCatalog(openai)
    && typeof direct.apiKeyEnv === 'string' && direct.apiKeyEnv === openai.apiKeyEnv
    && configuration.credentialRefs[direct.apiKeyEnv] !== previous?.credentialRefs[direct.apiKeyEnv]) {
    throw failure('MODEL_ROUTE_KEY_CONFLICT')
  }
  const changes = [...routes].filter(([provider, profile]) => {
    if (emptyCatalog(profile)) return false
    const ref = typeof profile.apiKeyEnv === 'string' ? profile.apiKeyEnv : undefined
    return !isDeepStrictEqual(profile, prior?.get(provider))
      || (ref !== undefined && configuration.credentialRefs[ref] !== previous?.credentialRefs[ref])
  })
  if (!changes.length) return
  await withOfficialModels(configuration, reader, async ctx => {
    for (const [provider, profile] of changes) {
      signal.throwIfAborted()
      if (typeof profile.apiKeyEnv === 'string') {
        const ref = configuration.credentialRefs[profile.apiKeyEnv]
        if (!ref || !await reader.resolveSecret(ref)) throw failure('MODEL_KEY_REQUIRED')
      }
      const local = provider === ollamaRoute(configuration.sections)
      if (local) await validateOllama(profile, signal)
      const configured = Array.isArray(profile.models)
        ? profile.models.flatMap(model => object(model) && typeof model.id === 'string' ? [model.id] : []) : []
      const models = configured.length ? configured : (await ctx.llm.listModels(provider)).slice(0, 1).map(model => model.id)
      if (!models.length) throw failure('MODEL_LISTING_INVALID')
      for (const model of models) {
        // Disable optional reasoning before asking for a short connectivity reply.
        const info = await ctx.llm.resolveModelInfo(provider, model, signal)
        // Saving several local models must not load them all into VRAM.
        // The explicit probe action still checks generation end to end.
        if (local && previous) continue
        const reasoningEffort = info.reasoning?.efforts.find(effort => effort.id === 'off')?.id
        const assembler = new BlockAssembler()
        for await (const chunk of ctx.llm.stream({ provider, model, messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK.' }] }], ...(reasoningEffort ? { reasoningEffort } : {}), maxTokens: 128, signal })) assembler.push(chunk)
        if (assembler.finish.kind !== 'stop' || !assembler.blocks().some(block => block.type === 'text' && block.text.trim())) throw failure('MODEL_GENERATION_FAILED')
      }
    }
  })
}
/** Action draft credentials are ephemeral; saved references are resolved only from the supplied reader. */
export function actionDraft(input: unknown, previous: ModelConfiguration | undefined): { configuration: ModelConfiguration; reader(base: SecretReader): SecretReader } {
  const candidate = parseInput(input), credentialRefs = { ...previous?.credentialRefs }
  for (const ref of candidate.removedCredentials) delete credentialRefs[ref]
  const used = new Set(symbolicReferences(candidate.sections))
  for (const ref of Object.keys(credentialRefs)) if (!used.has(ref)) delete credentialRefs[ref]
  for (const ref of Object.keys(candidate.secrets)) { if (!used.has(ref)) throw failure('MODEL_CREDENTIAL_UNUSED'); credentialRefs[ref] = ref }
  return { configuration: { sections: candidate.sections, credentialRefs }, reader: base => ({ resolveSecret: ref => Object.hasOwn(candidate.secrets, ref) ? Promise.resolve(candidate.secrets[ref]) : base.resolveSecret(ref) }) }
}
