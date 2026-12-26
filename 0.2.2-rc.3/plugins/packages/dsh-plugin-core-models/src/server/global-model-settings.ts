/** A single durable model configuration owned by the central Host. */
import { randomUUID } from 'node:crypto'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import type { KvUnit } from '@deepseek-ai/dsh-storage'
import { ConfigurationError, object, values, type SecretReader, type Values } from '../contracts/configuration.js'
import { openCredential, sealCredential } from './configuration/credential-vault.js'
import { actionDraft, configuredRoutes, describeModels, discoverModels, probeModels, streamConfiguredPrompt, type PromptRequest } from './configuration/controller.js'
import { providerModels } from './catalog/model-provider-catalog.js'
import { removeModel } from './catalog/catalog.js'
import type { ModelPublisher, PreparedModelPublication } from './native-models.js'
import { failure, only, parseConfiguration, parseInput, symbolicReferences, validateNativeCredentialOrigins, type ModelConfiguration } from './configuration/types.js'

export const modelSettingsUnit = { name: 'dsh_global_models', version: 2, tables: [], hasGlobal: true } as const
export interface GlobalModelSettingsView {
  readonly revision: string
  readonly values: Values
}
export interface GlobalModelSettings {
  read(): GlobalModelSettingsView
  action(revision: string, action: string, input: unknown, signal: AbortSignal): Promise<Values>
  save(revision: string, input: unknown, signal: AbortSignal, authorizeCommit: () => void | Promise<void>): Promise<GlobalModelSettingsView>
  streamPrompt(request: PromptRequest): AsyncIterable<StreamChunk>
}

interface Document {
  revision: string
  setupProvider?: string
  configuration: ModelConfiguration
  encryptedCredentials: Record<string, string>
}
type Unit = Pick<KvUnit, 'loadAll' | 'setGlobal' | 'close'>
const revisionPattern = /^[a-f0-9]{32}$/
const generatedReference = () => 'KEY_' + randomUUID().replaceAll('-', '').toUpperCase()

function invalid(code: string, status = 400): ConfigurationError {
  return Object.assign(failure(code), { status })
}

function parseDocument(value: unknown): Document {
  if (value === null) return { revision: '0', configuration: { sections: {}, credentialRefs: {} }, encryptedCredentials: {} }
  const stored = only(value, ['revision', 'setupProvider', 'configuration', 'encryptedCredentials'])
  if (typeof stored.revision !== 'string' || !revisionPattern.test(stored.revision)) throw invalid('MODEL_STORED_CONFIGURATION_INVALID', 503)
  const configuration = parseConfiguration(stored.configuration)
  if (!object(stored.encryptedCredentials)) throw invalid('MODEL_STORED_CONFIGURATION_INVALID', 503)
  const encryptedCredentials: Record<string, string> = {}
  for (const [ref, sealed] of Object.entries(stored.encryptedCredentials)) {
    if (typeof sealed !== 'string') throw invalid('MODEL_STORED_CONFIGURATION_INVALID', 503)
    encryptedCredentials[ref] = sealed
  }
  const keys = new Set(Object.values(configuration.credentialRefs))
  if (keys.size !== Object.keys(encryptedCredentials).length || [...keys].some(key => !Object.hasOwn(encryptedCredentials, key))) {
    throw invalid('MODEL_STORED_CONFIGURATION_INVALID', 503)
  }
  return { revision: stored.revision, setupProvider: readProvider(stored.setupProvider), configuration, encryptedCredentials }
}

function readProvider(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !/^(?::custom|[a-z][a-z0-9._-]{0,78})$/i.test(value)) throw invalid('MODEL_PROVIDER_INVALID')
  return value
}

function reader(document: Document): SecretReader {
  return { resolveSecret: async ref => Object.hasOwn(document.encryptedCredentials, ref) ? openCredential(ref, document.encryptedCredentials[ref]!) : undefined }
}

export class DurableModelSettings implements GlobalModelSettings {
  private readonly promptLifetime = new AbortController()
  private tail: Promise<unknown> = Promise.resolve()
  private closed = false
  private closing?: Promise<void>
  private document: Document
  static async open(unit: Unit, publisher: ModelPublisher): Promise<DurableModelSettings> {
    try {
      const document = parseDocument((await unit.loadAll()).global)
      for (const [ref, sealed] of Object.entries(document.encryptedCredentials)) await openCredential(ref, sealed)
      const publication = await publisher.prepare(document.configuration, reader(document))
      publication.commit()
      return new DurableModelSettings(unit, document, publisher)
    } catch (error) {
      try { await publisher.close() }
      finally { await unit.close() }
      throw error
    }
  }

  private constructor(private readonly unit: Unit, document: Document, private readonly publisher: ModelPublisher) {
    this.document = document
  }

  private current(revision?: string): Document {
    if (this.closed) throw invalid('MODEL_RUNTIME_CLOSED', 503)
    if (revision !== undefined && revision !== this.document.revision) throw invalid('MODEL_CONFIGURATION_CHANGED', 409)
    return this.document
  }

  read(): GlobalModelSettingsView {
    const { revision, setupProvider, configuration } = this.current()
    return { revision, values: values({ sections: configuration.sections, ...(setupProvider === undefined ? {} : { setupProvider }) }) }
  }

  /** Called only by the authenticated HTTP adapter. Do not expose through the global service. */
  async revealApiKey(revision: string, input: unknown, signal: AbortSignal): Promise<{ apiKey: string }> {
    signal.throwIfAborted()
    const current = this.current(revision)
    const provider = readProvider(only(input, ['provider']).provider)
    if (!provider || provider === ':custom') throw invalid('MODEL_PROVIDER_INVALID')
    const symbolic = configuredRoutes(current.configuration).get(provider)?.apiKeyEnv
    const ref = typeof symbolic === 'string' && Object.hasOwn(current.configuration.credentialRefs, symbolic)
      ? current.configuration.credentialRefs[symbolic] : undefined
    const apiKey = ref && await reader(current).resolveSecret(ref)
    signal.throwIfAborted()
    this.current(revision)
    if (!apiKey) throw invalid('MODEL_KEY_NOT_FOUND', 404)
    return { apiKey }
  }

  async action(revision: string, action: string, input: unknown, signal: AbortSignal): Promise<Values> {
    const existing = this.current(revision)
    if (action === 'listModels') {
      only(input, [])
      signal.throwIfAborted()
      const groups = await this.publisher.catalog(existing.configuration, signal)
      signal.throwIfAborted()
      this.current(revision)
      return values({ groups: groups.filter(group => group.models.length) })
    }
    if (action !== 'describe' && action !== 'discoverModels' && action !== 'probe') throw invalid('MODEL_ACTION_UNKNOWN', 404)
    signal.throwIfAborted()
    const raw = only(input, ['sections', 'secrets', 'removedCredentials', ...(action === 'discoverModels' ? ['settingsNs', 'request', 'preferEndpoint'] : [])])
    const { sections, secrets, removedCredentials, ...discovery } = raw
    const draft = actionDraft({ sections, secrets, removedCredentials }, existing.configuration)
    const readSecret = draft.reader(reader(existing))
    if (action === 'describe') return describeModels(draft.configuration, readSecret)
    if (action === 'discoverModels') {
      // The settings page asks only for the installed catalog when it needs capacity hints.
      // Never resolve a key or contact an endpoint for this request.
      if (discovery.preferEndpoint !== true && discovery.settingsNs === 'llm-pi-ai'
        && object(discovery.request) && typeof discovery.request.provider === 'string' && Object.keys(discovery.request).length === 1) {
        return values({ models: providerModels(discovery.request.provider).map(({ id, contextWindow, maxTokens }) => ({ id, contextWindow, maxTokens })) })
      }
      const ephemeralRefs = new Set(Object.keys(parseInput({ secrets }).secrets))
      return discoverModels(draft.configuration, readSecret, { ...discovery, preferEndpoint: true }, signal, { previous: existing.configuration, ephemeralRefs })
    }
    validateNativeCredentialOrigins(draft.configuration, existing.configuration)
    await probeModels(draft.configuration, readSecret, signal)
    return { ready: true }
  }

  save(revision: string, input: unknown, signal: AbortSignal, authorizeCommit: () => void | Promise<void>): Promise<GlobalModelSettingsView> {
    const pending = this.tail.then(async () => {
      const existing = this.current(revision)
      signal.throwIfAborted()
      // Unavailable providers must be removable. A deletion never supplies
      // settings and does not probe other models or issue inference requests.
      const deletion = object(input) && Object.hasOwn(input, 'removeModel')
      const next = deletion ? {
        ...existing, revision: randomUUID().replaceAll('-', ''),
        configuration: removeModel(existing.configuration, await this.publisher.catalog(), only(input, ['removeModel']).removeModel),
      } : await this.editedDocument(existing, input)
      signal.throwIfAborted()
      let publication: PreparedModelPublication | undefined
      try {
        if (!deletion && Object.keys(next.configuration.sections).length) await probeModels(next.configuration, reader(next), signal, existing.configuration)
        publication = await this.publisher.prepare(next.configuration, reader(next))
        await authorizeCommit()
        signal.throwIfAborted()
        this.current(revision)
        await this.commitDocument(next)
      } catch (error) {
        await publication?.rollback()
        throw error
      }
      this.document = next
      publication.commit()
      return this.read()
    })
    this.tail = pending.catch(() => {})
    return pending
  }

  private async editedDocument(existing: Document, input: unknown): Promise<Document> {
    const { setupProvider, ...raw } = only(input, ['sections', 'secrets', 'removedCredentials', 'setupProvider'])
    const selection = readProvider(setupProvider)
    const { sections, secrets, removedCredentials } = parseInput(raw)
    const used = new Set(symbolicReferences(sections)), removed = new Set(removedCredentials)
    const credentialRefs: Record<string, string> = {}, encryptedCredentials: Record<string, string> = {}
    for (const symbolic of Object.keys(secrets)) if (!used.has(symbolic)) throw invalid('MODEL_CREDENTIAL_UNUSED')
    for (const symbolic of used) {
      const supplied = Object.hasOwn(secrets, symbolic), key = supplied ? generatedReference() : existing.configuration.credentialRefs[symbolic]
      if (!key || removed.has(symbolic)) continue
      credentialRefs[symbolic] = key
      encryptedCredentials[key] = supplied ? await sealCredential(key, secrets[symbolic]!) : existing.encryptedCredentials[key]!
    }
    const next: Document = { revision: randomUUID().replaceAll('-', ''), ...(selection === undefined ? {} : { setupProvider: selection }), configuration: { sections, credentialRefs }, encryptedCredentials }
    validateNativeCredentialOrigins(next.configuration, existing.configuration)
    return next
  }

  private async commitDocument(next: Document): Promise<void> {
    try { await this.unit.setGlobal(next) }
    catch (error) {
      // A dropped database acknowledgement can follow a successful commit.
      const stored = await this.unit.loadAll().then(row => row.global, () => undefined)
      if (!object(stored) || stored.revision !== next.revision) throw error
    }
  }

  streamPrompt(request: PromptRequest): AsyncIterable<StreamChunk> {
    const document = this.current()
    const signal = AbortSignal.any([request.signal, this.promptLifetime.signal])
    return streamConfiguredPrompt(document.configuration, reader(document), { ...request, signal })
  }

  close(): Promise<void> {
    if (this.closing) return this.closing
    this.closed = true
    this.promptLifetime.abort(invalid('MODEL_RUNTIME_CLOSED', 503))
    return this.closing = this.tail.then(async () => {
      try { await this.publisher.close() }
      finally { await this.unit.close() }
    })
  }
}
