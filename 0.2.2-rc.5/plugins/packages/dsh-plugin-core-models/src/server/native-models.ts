/** Publish database-owned official adapters on the central LLM service. */
import type { CatalogGroup } from '../contracts/catalog.js'
import type { Context } from '@deepseek-ai/cordis'
import LlmRuntime, {
  LlmAdapter, LlmError, freezeMessage, type AdapterRegistrationHandle, type GenerateOptions, type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import type { SecretReader } from '../contracts/configuration.js'
import { mountOfficialModels } from './configuration/controller.js'
import { materializedSections, type ModelConfiguration } from './configuration/types.js'
import { detailsForProvider } from './catalog/model-details.js'
import { applyPolicy, enforceTools, modelPolicy, ollamaPolicies } from './catalog/ollama.js'

/** Capture exact adapters as the released plugin registers them, without inspecting LlmRuntime internals. */
class StagingRuntime extends LlmRuntime {
  readonly routes = new Map<string, LlmAdapter>()

  override registerAdapter(ids: string[], adapter: LlmAdapter): AdapterRegistrationHandle {
    const native = super.registerAdapter(ids, adapter)
    let owned = ids
    const publish = () => { for (const id of owned) this.routes.set(id, adapter) }
    const unpublish = () => { for (const id of owned) this.routes.delete(id) }
    publish()
    return Object.assign(() => { native(); unpublish() }, {
      replace: (next: string[]) => {
        native.replace(next)
        unpublish()
        owned = next
        publish()
      },
    })
  }
}

class Generation {
  private users = 0
  private retired = false
  private closing?: Promise<void>

  constructor(
    private readonly ctx: Context,
    readonly routes: ReadonlyMap<string, LlmAdapter>,
    readonly policy: ReturnType<typeof ollamaPolicies>,
  ) {}

  get ids(): string[] { return [...this.routes.keys()] }

  retain(): () => void {
    this.users++
    let active = true
    return () => {
      if (!active) return
      active = false
      this.users--
      if (this.retired && this.users === 0) void this.close().catch(() => {})
    }
  }

  retire(): void {
    this.retired = true
    if (this.users === 0) void this.close().catch(() => {})
  }

  close(): Promise<void> {
    this.closing ??= this.ctx.fiber.dispose()
    return this.closing
  }
}

export interface PreparedModelPublication {
  commit(): void
  rollback(): Promise<void>
}

export interface ModelPublisher {
  catalog(configuration?: ModelConfiguration, signal?: AbortSignal): Promise<CatalogGroup[]>
  prepare(configuration: ModelConfiguration, reader: SecretReader): Promise<PreparedModelPublication>
  close(): Promise<void>
}

/** A stable registration swaps complete committed generations and retains active streams. */
export class NativeModels extends LlmAdapter implements ModelPublisher {
  private readonly prepared = new FinalizationRegistry<() => void>(release => release())
  private readonly generations = new Set<Generation>()
  private active?: Generation
  private candidate?: Generation
  private registration?: AdapterRegistrationHandle

  constructor(private readonly host: Context) { super() }

  async prepare(configuration: ModelConfiguration, reader: SecretReader): Promise<PreparedModelPublication> {
    // The live and candidate adapters overlap until commit. Each needs its own pi-ai registry
    // while inheriting the host's attachment and filesystem capabilities.
    const scope = this.host.isolate('llm').isolate('piAiProviders').isolate('credentials')
      .isolate('deepseekAuth').isolate('loader').isolate('launchEnvironment')
    const fiber = scope.plugin(async ctx => {
      await ctx.plugin(StagingRuntime).await()
      await mountOfficialModels(ctx, configuration, reader)
    })
    const ctx = fiber.ctx
    try {
      await fiber.await()
      const next = new Generation(ctx, new Map((ctx.get('llm') as StagingRuntime).routes), ollamaPolicies(configuration.sections))
      this.generations.add(next)
      // Release bookkeeping when the staged context, including voluntary retirement, completes.
      ctx.effect(() => () => { this.generations.delete(next) })
      const previous = this.active
      this.candidate = next
      try {
        // Hold new IDs without publishing their uncommitted model or secret. Existing routes continue
        // serving the previous generation while the database commits.
        this.replace([...new Set([...(previous?.ids ?? []), ...next.ids])])
      } catch (error) {
        this.candidate = undefined
        throw error
      }
      return {
        commit: () => {
          this.active = next
          this.candidate = undefined
          this.replace(next.ids)
          previous?.retire()
        },
        rollback: async () => {
          this.candidate = undefined
          try { this.replace(previous?.ids ?? []) }
          finally { await next.close() }
        },
      }
    } catch (error) {
      await ctx.fiber.dispose()
      throw error
    }
  }

  private replace(ids: string[]): void {
    if (this.registration !== undefined) this.registration.replace(ids)
    else if (ids.length > 0) this.registration = this.host.llm.registerAdapter(ids, this)
  }

  async close(): Promise<void> {
    this.registration?.()
    this.active = undefined
    this.candidate = undefined
    await Promise.allSettled([...this.generations].map(generation => generation.close()))
  }

  override providerInfo(provider: string) {
    return (this.active?.routes.get(provider) ?? this.candidate?.routes.get(provider))?.providerInfo(provider)
      ?? super.providerInfo(provider)
  }

  override providerRetryPolicy(provider: string) {
    return this.active?.routes.get(provider)?.providerRetryPolicy(provider)
  }

  override imageRequestPricing(provider: string, model: string) {
    return this.active?.routes.get(provider)?.imageRequestPricing(provider, model)
  }

  override imageRequestTarget(provider: string, model: string, image: Parameters<LlmAdapter['imageRequestTarget']>[2]) {
    return this.active?.routes.get(provider)?.imageRequestTarget(provider, model, image)
      ?? super.imageRequestTarget(provider, model, image)
  }

  override async listModels(provider: string) {
    // An ID reserved for a durable write may already be listed. Its models remain unavailable until commit.
    if (!this.active?.routes.has(provider)) return []
    return this.use(provider, adapter => adapter.listModels(provider))
  }

  /** Use the published generation, including live listings, never a selected editor's draft. */
  async catalog(configuration?: ModelConfiguration, signal?: AbortSignal): Promise<CatalogGroup[]> {
    const current = this.active
    if (!current) return []
    const release = current.retain()
    try {
      const sections = configuration && materializedSections(configuration)
      return await Promise.all(current.ids.map(async provider => {
        const adapter = current.routes.get(provider)!
        const models = await adapter.listModels(provider)
        const details = sections && detailsForProvider(sections, provider, adapter, signal)
        return { provider, name: adapter.providerInfo(provider).name,
          models: await Promise.all(models.map(async ({ id, name }) => ({
            id, name: name || id, ...await details?.(id),
          }))) }
      }))
    } finally { release() }
  }

  override resolveModel(provider: string, model: string, signal?: AbortSignal) {
    const policy = this.active?.policy(provider, model)
    return this.use(provider, async adapter => modelPolicy(await adapter.resolveModel(provider, model, signal), policy))
  }

  override async prepareCall(provider: string, model: string, signal?: AbortSignal) {
    const { generation, adapter } = this.route(provider)
    const dispose = generation.retain()
    const collector = this.prepared
    let released = false
    const release = () => {
      released = true
      dispose()
    }
    try {
      const call = await adapter.prepareCall(provider, model, signal)
      signal?.throwIfAborted()
      signal?.addEventListener('abort', release, { once: true })
      const policy = generation.policy(provider, model)
      const prepared = {
        model: modelPolicy(call.model, policy),
        async *stream(request: GenerateOptions) {
          signal?.removeEventListener('abort', release)
          collector.unregister(prepared)
          if (released) throw new LlmError('Prepared model call is unavailable', 'INVALID_PREPARED_CALL')
          try { yield* enforceTools(call.stream(applyPolicy(forAdapter(request, generation, adapter), policy)), policy) }
          finally { release() }
        },
      }
      collector.register(prepared, () => { signal?.removeEventListener('abort', release); release() }, prepared)
      return prepared
    } catch (error) {
      release()
      throw error
    }
  }

  override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    const { generation, adapter } = this.route(request.provider)
    const release = generation.retain()
    const policy = generation.policy(request.provider, request.model)
    try { yield* enforceTools(adapter.stream(applyPolicy(forAdapter(request, generation, adapter), policy)), policy) }
    finally { release() }
  }

  private route(provider: string) {
    const generation = this.active
    const adapter = generation?.routes.get(provider)
    if (generation === undefined || adapter === undefined) throw new LlmError('Model provider is unavailable', 'NO_ADAPTER')
    return { generation, adapter }
  }

  private async use<T>(provider: string, operation: (adapter: LlmAdapter) => Promise<T>): Promise<T> {
    const { generation, adapter } = this.route(provider)
    const release = generation.retain()
    try { return await operation(adapter) }
    finally { release() }
  }
}

function forAdapter(request: GenerateOptions, generation: Generation, adapter: LlmAdapter): GenerateOptions {
  let changed = false
  const messages = request.messages.map(message => {
    if (message.role !== 'assistant' || message.source.replayState === undefined
      || generation.routes.get(message.source.provider) === adapter) return message
    changed = true
    const { replayState: _, ...source } = message.source
    return freezeMessage({ ...message, source })
  })
  if (!changed) return request
  Object.freeze(messages)
  return Object.freeze({ ...request, messages })
}
