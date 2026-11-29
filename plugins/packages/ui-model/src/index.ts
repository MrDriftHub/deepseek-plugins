/** Global Models UI metadata. Configuration ownership lives in this bundle's public module. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-storage'
import z from '@deepseek-ai/schemastery'
import type { GlobalModelSettings } from './global-model-settings.js'

declare module '@deepseek-ai/cordis' {
  interface Context {
    globalModelSettings: GlobalModelSettings
  }
}

export const Config = z.object({
  managementOrigin: z.string().default('http://127.0.0.1:3080'),
  backend: z.union(['postgres', 'mongodb']),
})

function httpOrigin(input: string): string {
  const url = new URL(input)
  if (url.origin !== input || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid model configuration origin')
  return url.origin
}

export async function apply(ctx: Context, config: { managementOrigin: string; backend?: 'postgres' | 'mongodb' }): Promise<void> {
  const managementOrigin = httpOrigin(config.managementOrigin)
  ctx.on('webserver/index-inject', table => { table.push({ kind: 'global', name: '__DSH_MODEL_CONFIGURATION_ORIGIN__', value: managementOrigin }) })
  if (!config.backend) return
  const backend = config.backend
  await ctx.inject(['storage', 'storage.backend.' + backend, 'webServer', 'llm', 'connection', 'userAuth'], async active => {
    const facet = active.storage.backend.get(backend).kv
    if (!facet) throw new Error('The selected model configuration backend must provide durable KV storage')
    const { DurableModelSettings, modelSettingsUnit } = await import('./global-model-settings.js')
    const { NativeModels } = await import('./native-models.js')
    const { registerNativeModelApi } = await import('./native-model-api.js')
    const settings = await DurableModelSettings.open(await facet.open(modelSettingsUnit), new NativeModels(active))
    active.effect(() => () => settings.close(), 'models: close central model configuration')
    registerNativeModelApi(active, new URL(managementOrigin), settings)
    active.provide('globalModelSettings', settings)
  })
}
