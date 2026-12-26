/** Global Models UI metadata. Configuration ownership lives in this bundle's public module. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { ModelsPersistenceV1 } from '../contracts/persistence.js'
import type { GlobalModelSettings } from './global-model-settings.js'

declare module '@deepseek-ai/cordis' {
  interface Context {
    globalModelSettings: GlobalModelSettings
  }
}

export async function apply(ctx: Context): Promise<void> {
  ctx.inject(['access.permissions'], scope => {
    const registry = scope.get('access.permissions') as { register(tree: object): () => void }
    scope.effect(() => registry.register({
      id: 'models', label: '模型', children: [
        { id: 'manage', label: '模型', type: 'page' },
      ],
    }))
  })
  await ctx.inject(['persistence.models', 'webServer', 'llm', 'connection', 'userAuth'], async active => {
    const storage = active.get('persistence.models') as ModelsPersistenceV1
    const facet = storage?.version === 1 ? storage.kv : undefined
    if (!facet) throw new Error('Model settings require a KV storage service')
    const { DurableModelSettings, modelSettingsUnit } = await import('./global-model-settings.js')
    const { NativeModels } = await import('./native-models.js')
    const { registerNativeModelApi } = await import('./native-model-api.js')
    const settings = await DurableModelSettings.open(await facet.open(modelSettingsUnit), new NativeModels(active))
    active.effect(() => () => settings.close(), 'models: close central model configuration')
    registerNativeModelApi(active, settings)
    active.provide('globalModelSettings', Object.freeze({
      read: settings.read.bind(settings),
      action: settings.action.bind(settings),
      save: settings.save.bind(settings),
      streamPrompt: settings.streamPrompt.bind(settings),
    } satisfies GlobalModelSettings))
  })
}
