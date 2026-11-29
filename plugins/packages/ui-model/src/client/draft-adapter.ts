/** Official Models store and operations over one owner-managed configuration draft; no tenant settings are written. */
import type { CredentialInfo, LlmConfigurableProvider, LlmDiscoveredModel, LlmProviderInfo, SettingsNamespaceView, SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client'
import type { ConfigurationFormContext, FormValues } from '../contracts.js'
import type { SettingsDescribeFace, SettingsMirrorSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import { ModelsSettingsStore } from './store.ts'
import type { ModelsOperations, SettingsWriteOutcome } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import { SettingsSchemaService } from './settings-schema.ts'

export const MODEL_SECTIONS = ['llm-deepseek', 'llm-pi-ai'] as const
type Section = typeof MODEL_SECTIONS[number]
export interface ModelDraftValues extends FormValues {
  sections: Partial<Record<Section, Record<string, unknown>>>
  secrets: Record<string, string>
  removedCredentials: string[]
}
export interface ModelDescription {
  providers: LlmProviderInfo[]
  configurableProviders: LlmConfigurableProvider[]
  namespaces: SettingsNamespaceView[]
  credentials: Record<string, CredentialInfo>
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const reference = (value: string): boolean => /^[A-Z_][A-Z0-9_]{0,127}$/.test(value)
const copy = <T,>(value: T): T => structuredClone(value)
function section(value: unknown): Record<string, unknown> {
  if (!object(value)) throw new Error('模型配置格式不正确。')
  return copy(value)
}
/** Preserve full settings subtrees. Keys are restored only from the host's explicit, unsaved memory draft; never from a server view. */
export function initialModelDraft(value: FormValues, localDraft?: FormValues): ModelDraftValues {
  const input = localDraft ?? value, source = object(input.sections) ? input.sections : {}, secrets: Record<string, string> = {}, removedCredentials: string[] = []
  if (localDraft) {
    if (!object(localDraft.sections) || localDraft.secrets !== undefined && !object(localDraft.secrets)) throw new Error('模型配置草稿格式不正确。')
    for (const [ref, secret] of Object.entries(object(localDraft.secrets) ? localDraft.secrets : {})) {
      if (!reference(ref) || typeof secret !== 'string' || !secret || secret.length > 65536 || /[\r\n\0]/.test(secret)) throw new Error('模型凭据草稿格式不正确。')
      secrets[ref] = secret
    }
    const removed = localDraft.removedCredentials ?? []
    if (!Array.isArray(removed) || removed.length > 256 || !removed.every(ref => typeof ref === 'string' && reference(ref) && !Object.hasOwn(secrets, ref))) throw new Error('模型凭据草稿格式不正确。')
    removedCredentials.push(...new Set(removed))
  }
  return { sections: Object.fromEntries(MODEL_SECTIONS.filter(ns => Object.hasOwn(source, ns)).map(ns => [ns, section(source[ns])])), secrets, removedCredentials }
}
function description(value: Record<string, unknown>): ModelDescription {
  const provider = (entry: unknown): entry is LlmProviderInfo => object(entry) && typeof entry.id === 'string' && typeof entry.name === 'string'
  const configurable = (entry: unknown): entry is LlmConfigurableProvider => object(entry) && typeof entry.provider === 'string' && typeof entry.displayName === 'string' && typeof entry.settingsNs === 'string' && Array.isArray(entry.settingsPath) && entry.settingsPath.every(item => typeof item === 'string')
  const namespace = (entry: unknown): entry is SettingsNamespaceView => object(entry) && typeof entry.ns === 'string' && MODEL_SECTIONS.includes(entry.ns as Section) && object(entry.schema) && object(entry.value) && typeof entry.revision === 'number' && Number.isSafeInteger(entry.revision) && Array.isArray(entry.secrets)
  if (!Array.isArray(value.providers) || !value.providers.every(provider) || !Array.isArray(value.configurableProviders) || !value.configurableProviders.every(configurable) || !Array.isArray(value.namespaces) || !value.namespaces.every(namespace) || !object(value.credentials)) throw new Error('无法读取模型配置，请重新打开。')
  const credentials: Record<string, CredentialInfo> = {}
  for (const [name, entry] of Object.entries(value.credentials)) {
    if (!reference(name) || !object(entry) || typeof entry.configured !== 'boolean' || typeof entry.writable !== 'boolean') throw new Error('无法读取模型凭据状态。')
    credentials[name] = { configured: entry.configured, writable: entry.writable, ...(typeof entry.source === 'string' ? { source: entry.source } : {}) }
  }
  return { providers: value.providers.filter(entry => entry.id !== 'deepseek-account'), configurableProviders: value.configurableProviders.filter(entry => entry.provider !== 'deepseek-account'), namespaces: value.namespaces, credentials }
}

export interface ModelDraftAdapter {
  controller: ModelsSettingsStore
  operations: ModelsOperations
  schema: SettingsSchemaOperations
  read(): ModelDraftValues
  removeProvider(settingsNs: string, settingsPath: readonly string[], credentialRef?: string): Promise<void>
  setDisabled(value: boolean): void
  dispose(): void
}
/** @param context - The administrator configuration owner's action channel and redacted view. @returns Local operations and the original official Models store. */
export function createModelDraftAdapter(context: ConfigurationFormContext): ModelDraftAdapter {
  const schema: SettingsSchemaOperations = new SettingsSchemaService()
  let draft = initialModelDraft(context.values, context.draft), version = 0, disabled = context.disabled, disposed = false
  const revisions = new Map<string, number>(), listeners = new Set<() => void>()
  let mirror: SettingsMirrorSnapshot = { status: 'idle', view: undefined, error: null }
  let held: { version: number; promise: Promise<ModelDescription> } | undefined
  const assertOpen = (): void => { if (disposed) throw new Error('模型配置页面已关闭。') }
  const read = (): ModelDraftValues => { assertOpen(); return copy(draft) }
  const request = async (action: string, input: Record<string, unknown>): Promise<Record<string, unknown>> => {
    assertOpen()
    if (!context.request) throw new Error('模型配置服务暂不可用，请重新打开。')
    const answer = await context.request(action, input)
    assertOpen(); return answer
  }
  const notify = (): void => { for (const listener of listeners) listener() }
  const describe = (): Promise<ModelDescription> => {
    assertOpen()
    if (held?.version === version) return held.promise
    const generation = version
    const pending = request('describe', read()).then(value => {
      const result = description(value)
      result.namespaces = result.namespaces.map(view => ({ ...view, revision: revisions.get(view.ns) ?? 0 }))
      if (!disposed && generation === version) { mirror = { status: 'ready', error: null, view: { namespaces: result.namespaces, writable: !disabled, hasDocument: false } }; notify() }
      return result
    }).catch(error => {
      if (held?.promise === pending) held = undefined
      if (!disposed && generation === version) {
        mirror = { ...mirror, status: 'ready', error: error instanceof Error ? error.message : '无法读取模型配置。' }
        notify()
      }
      throw error
    })
    held = { version, promise: pending }; return pending
  }
  const face: SettingsDescribeFace = {
    getSnapshot: () => mirror,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    async ensure() { try { await describe() } catch { /* The official store projects the mirror error. */ } },
    acceptView(view) { if (mirror.view) { mirror = { ...mirror, view: { ...mirror.view, namespaces: mirror.view.namespaces.map(value => value.ns === view.ns ? view : value) } }; notify() } },
  }
  const answer = async <T,>(read: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: { message: string } }> => {
    try { return { ok: true, value: await read() } } catch (error) { return { ok: false, error: { message: error instanceof Error ? error.message : '无法读取模型配置。' } } }
  }
  const controller = new ModelsSettingsStore({ remote: {
    llm: { listProviders: () => answer(async () => (await describe()).providers), listConfigurableProviders: () => answer(async () => (await describe()).configurableProviders) },
    credentials: { describe: refs => answer(async () => { const value = (await describe()).credentials; return Object.fromEntries(refs.map(ref => [ref, value[ref] ?? { configured: false, writable: !disabled }])) }) },
    session: { async modelCatalog() { return { ok: true, value: { groups: [] } } } },
  } }, schema, face)
  let writing: Promise<unknown> = Promise.resolve()
  const change = <T,>(operation: () => Promise<T>): Promise<T> => {
    const task = writing.then(async () => {
      assertOpen(); if (disabled) throw new Error('当前模型配置不可编辑。')
      const before = read(), previousRevisions = new Map(revisions)
      try { const result = await operation(); assertOpen(); context.changed(); return result }
      catch (error) {
        if (!disposed) { draft = before; revisions.clear(); for (const [key, value] of previousRevisions) revisions.set(key, value); version++; held = undefined }
        else { for (const key of Object.keys(before.secrets)) delete before.secrets[key] }
        throw error
      }
    })
    writing = task.catch(() => {}); return task
  }
  const failure = (error: unknown): string => error instanceof Error ? error.message : '模型配置操作失败。'
  const operations: ModelsOperations = {
    async writeSettings(ns, ops: SettingsPathOpView[], expectedRevision): Promise<SettingsWriteOutcome> {
      try { return await change(async () => {
        if (!MODEL_SECTIONS.includes(ns as Section)) throw new Error('不支持的模型配置。')
        const revision = revisions.get(ns) ?? 0
        if (expectedRevision !== undefined && expectedRevision !== revision) return { kind: 'conflict', message: '配置已变化，请重新打开此编辑项。' }
        let value = draft.sections[ns as Section] ?? {}
        for (const op of ops) {
          if (op.path.some((key: string) => ['__proto__', 'prototype', 'constructor'].includes(key))) throw new Error('模型配置路径不正确。')
          value = op.path.length === 0 ? op.op === 'set' ? section(op.value) : {} : op.op === 'set' ? schema.setPath(value, op.path, op.value) : schema.deletePath(value, op.path)
        }
        draft.sections[ns as Section] = value; revisions.set(ns, revision + 1); version++; held = undefined
        const view = (await describe()).namespaces.find(value => value.ns === ns)
        if (!view) throw new Error('模型配置服务没有返回当前供应商。')
        return { kind: 'written', view }
      }) } catch (error) { return { kind: 'refused', message: failure(error) } }
    },
    async storeCredential(ref, value) {
      try { await change(async () => {
        if (!reference(ref) || !value || /[\r\n\0]/.test(value)) throw new Error('API Key格式不正确。')
        const official = mirror.view?.namespaces.find(view => view.ns === 'llm-deepseek')
        if (!draft.sections['llm-deepseek'] && official && schema.getPath(official.value, ['apiKeyEnv']) === ref) draft.sections['llm-deepseek'] = {}
        draft.secrets[ref] = value; draft.removedCredentials = draft.removedCredentials.filter(value => value !== ref); version++; held = undefined; await describe()
      }); return undefined }
      catch (error) { return failure(error) }
    },
    async removeCredential(ref) {
      try { await change(async () => { if (!reference(ref)) throw new Error('模型凭据引用不正确。'); delete draft.secrets[ref]; if (!draft.removedCredentials.includes(ref)) draft.removedCredentials.push(ref); version++; held = undefined; await describe() }); return undefined }
      catch (error) { return failure(error) }
    },
    async discoverModels(settingsNs, input, preferEndpoint) {
      try {
        if (!MODEL_SECTIONS.includes(settingsNs as Section)) throw new Error('不支持的模型供应商。')
        const value = await request('discoverModels', { ...read(), settingsNs, request: copy(input), ...(preferEndpoint ? { preferEndpoint } : {}) })
        if (value.kind === 'refused' && typeof value.message === 'string') return { kind: 'refused', message: value.message }
        const models = value.models
        const discovered = (item: unknown): item is LlmDiscoveredModel => object(item) && typeof item.id === 'string'
        if (!Array.isArray(models) || !models.every(discovered)) throw new Error('模型服务没有返回可用的模型列表。')
        return { kind: 'found', models }
      } catch (error) { return { kind: 'refused', message: failure(error) } }
    },
  }
  return { controller, operations, schema, read,
    async removeProvider(ns, path, ref) {
      await change(async () => {
        if (ns !== 'llm-pi-ai' || path.length !== 2 || path[0] !== 'providers' || ['__proto__', 'prototype', 'constructor'].includes(path[1]!)) {
          throw new Error('不支持删除此模型供应商。')
        }
        const section = draft.sections[ns]
        if (!section || !schema.hasPath(section, path)) throw new Error('模型供应商已变化，请重新打开设置。')
        draft.sections[ns] = schema.deletePath(section, path)
        const otherProfiles = draft.sections[ns]?.providers
        const remainingRefs = object(otherProfiles) ? Object.values(otherProfiles).map(profile => object(profile) ? profile.apiKeyEnv : undefined) : []
        const deepSeek = draft.sections['llm-deepseek']
        if (deepSeek) remainingRefs.push(deepSeek.apiKeyEnv ?? 'DEEPSEEK_API_KEY')
        if (ref && !remainingRefs.includes(ref)) {
          delete draft.secrets[ref]
          if (!draft.removedCredentials.includes(ref)) draft.removedCredentials.push(ref)
        }
        revisions.set(ns, (revisions.get(ns) ?? 0) + 1); version++; held = undefined
        await describe()
      })
      await controller.load()
    },
    setDisabled(value) { if (disposed) return; disabled = value; if (mirror.view) { mirror = { ...mirror, view: { ...mirror.view, writable: !value } }; notify() }; void controller.load().catch(() => {}) },
    dispose() { disposed = true; for (const key of Object.keys(draft.secrets)) delete draft.secrets[key]; draft.removedCredentials.length = 0; listeners.clear(); held = undefined },
  }
}
