/** Short-lived official LLM compositions for metadata, validation, discovery and actual probes. */
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { BlockAssembler, ReasoningEffortId, type GenerateOptions, type LlmModelDiscoveryRequest, type RequestUserInput, type StreamChunk, type TextBlock } from '@deepseek-ai/dsh-llm'
import * as DeepSeek from '@deepseek-ai/dsh-llm-deepseek-api-key'
import * as PiAi from '@deepseek-ai/dsh-llm-pi-ai'
import { CredentialProvider, type CredentialRef, type ResolvedCredential, type CredentialInfo, type CredentialKey, type CredentialRecord, type CredentialRecordInfo, type CredentialRecordEntry } from '@deepseek-ai/dsh-credentials'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { ConfigurationError, object, values, type SecretReader, type Values } from './contracts.js'
import { effective, failure, formSchema, materializedSections, namespaces, only, parseInput, symbolicReferences, type ModelConfiguration } from './types.js'
import { endpoint, setupProviderBaseURL, setupProviderProtocol } from './model-provider-catalog.js'
import { discoverEndpointModels } from './endpoint-models.js'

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
  new ReadCredentials(ctx, reader)
  if (ctx.get('llm') === undefined) await ctx.plugin(LlmRuntime).await()
  const sections = materializedSections(configuration)
  if (sections['llm-deepseek'] || options.catalog) {
    await ctx.plugin(DeepSeek, sections['llm-deepseek']).await()
  }
  if (sections['llm-pi-ai'] || options.catalog) {
    await ctx.plugin(PiAi, sections['llm-pi-ai']).await()
  }
  if (options.strict !== false && ctx.llm.listConfigurableProviders().some(entry => entry.error)) throw failure()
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
      for await (const chunk of ctx.llm.stream({ provider, model, messages, system, maxTokens, temperature, signal,
        ...(reasoningEffort ? { reasoningEffort: ReasoningEffortId(reasoningEffort) } : {}) })) {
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
function deepSeekOptions(configuration: ModelConfiguration) {
  return DeepSeek.resolveAdapterOptions(DeepSeek.plainOptions(DeepSeek.Config(configuration.sections['llm-deepseek'] ?? {})))
}
export async function describeModels(configuration: ModelConfiguration, reader: SecretReader): Promise<Values> {
  return withOfficialModels(configuration, reader, async ctx => {
    const credentials: Record<string, { configured: boolean; writable: boolean }> = {}
    for (const ref of symbolicReferences(configuration.sections)) credentials[ref] = { configured: !!(configuration.credentialRefs[ref] && await reader.resolveSecret(configuration.credentialRefs[ref]!)), writable: true }
    const views = namespaces.map(ns => ({ ns, schema: formSchema(ns), value: effective(ns, configuration.sections[ns] ?? {}), base: effective(ns, {}), user: configuration.sections[ns] ?? {}, autoGenerate: false, applies: 'live', secrets: [], revision: 0 }))
    const configurableProviders = ctx.llm.listConfigurableProviders().filter(entry => entry.provider !== 'deepseek-account')
      .map(entry => entry.settingsNs === 'llm-deepseek'
        ? { ...entry, defaultBaseURL: entry.defaultBaseURL ?? (deepSeekOptions(configuration) as unknown as { baseURL?: string }).baseURL }
        : { ...entry, setupProtocol: setupProviderProtocol(entry.provider) })
    return values(JSON.parse(JSON.stringify({ providers: ctx.llm.listProviders().filter(entry => entry.id !== 'deepseek-account'), configurableProviders, namespaces: views, credentials })))
  }, { catalog: true, strict: false })
}
function discoveryProfile(configuration: ModelConfiguration, settingsNs: string, provider?: string) {
  if (settingsNs === 'llm-deepseek') {
    const resolved = deepSeekOptions(configuration)
    return { reference: resolved.apiKeyEnv, baseURL: (resolved as unknown as { baseURL?: string }).baseURL, api: 'anthropic-messages' }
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
    if (!base) throw failure('MODEL_URL_INVALID')
    const url = new URL(endpoint(base))
    let key = parsed.apiKey?.trim()
    if (!key && profile.reference) {
      const ref = configuration.credentialRefs[profile.reference]
      const previous = credentials?.previous
      const saved = previous?.sections[ns] ? discoveryProfile(previous, ns, parsed.provider) : undefined
      const trusted = saved?.reference === profile.reference && saved.baseURL && !saved.baseURL.includes('{')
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
/** Probe every configured route through the actual official streaming path, with bounded output. */
export async function probeModels(configuration: ModelConfiguration, reader: SecretReader, signal: AbortSignal): Promise<void> {
  await withOfficialModels(configuration, reader, async ctx => {
    if (!Object.keys(configuration.sections).length) throw failure('MODEL_CONFIGURATION_REQUIRED')
    for (const ref of symbolicReferences(configuration.sections)) if (!configuration.credentialRefs[ref] || !await reader.resolveSecret(configuration.credentialRefs[ref]!)) throw failure('MODEL_KEY_REQUIRED')
    const providers = ctx.llm.listProviders()
    if (!providers.length) throw failure('MODEL_CONFIGURATION_REQUIRED')
    for (const provider of providers) {
      signal.throwIfAborted()
      const models = await ctx.llm.listModels(provider.id)
      const first = models[0]
      if (!first) throw failure('MODEL_LISTING_INVALID')
      // A short connectivity question must not spend its whole budget on optional reasoning.
      const info = await ctx.llm.resolveModelInfo(provider.id, first.id, signal)
      const reasoningEffort = info.reasoning?.efforts.find(effort => effort.id === 'off')?.id
      const assembler = new BlockAssembler()
      for await (const chunk of ctx.llm.stream({ provider: provider.id, model: first.id, messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK.' }] }], ...(reasoningEffort ? { reasoningEffort } : {}), maxTokens: 128, signal })) assembler.push(chunk)
      if (assembler.finish.kind !== 'stop' || !assembler.blocks().some(block => block.type === 'text' && block.text.trim())) throw failure('MODEL_GENERATION_FAILED')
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
