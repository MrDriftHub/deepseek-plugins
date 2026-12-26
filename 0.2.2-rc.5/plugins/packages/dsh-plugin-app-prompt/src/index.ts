import { recordPrompt } from './server/audit.js'
import type { Context } from './contracts/runtime.js'
import type { PromptPersistence } from './contracts/persistence.js'
import { promptBase } from './contracts/api.js'
import { authorize } from './server/access/authorize.js'
import { registerPermissions } from './server/access/permissions.js'
import { enhancerRoute, type WebRoute } from './server/http/routes.js'
import { registerOrdinary } from './server/slots/ordinary-chat.js'
import { registerWorkspace } from './server/slots/workspace-chat.js'
import { systemSettings } from './server/system/settings.js'
import { optimizationSettings } from './server/optimization/settings.js'
import { currentConfig } from './server/optimization/config.js'
import { configuredSelection, defaultSelection, streamModel } from './server/optimization/generate.js'

export const name = 'app-prompt'
export const inject = ['webServer', 'connection', 'llm', 'persistence.prompt']

/** The Host web server face this plugin uses. */
interface WebServerLike {
  register(route: WebRoute): () => void
}

export async function apply(ctx: Context) {
  const storage = ctx.get('persistence.prompt') as PromptPersistence
  const [system, optimization] = await Promise.all([systemSettings(storage), optimizationSettings(storage.optimization)])
  registerPermissions(ctx)
  registerOrdinary(ctx, system)
  registerWorkspace(ctx, system)
  const webServer = ctx.get('webServer') as WebServerLike | undefined
  if (webServer === undefined) throw new Error('app-prompt 需要宿主 webServer 服务')

  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort(), 'prompt: cancel in-flight calls')
  ctx.effect(() => webServer.register(enhancerRoute({
    prefix: promptBase,
    signal: lifetime.signal,
    system, optimization,
    audit: (req, res, section, event) => recordPrompt(ctx, req, res, section, event),
    authorize: (req, capability) => authorize(ctx, req, capability),
    config: () => currentConfig(optimization.get()),
    stream: request => streamModel(ctx, request),
    selection: () => {
      const { provider, model, reasoningEffort } = optimization.get()
      return configuredSelection(provider, model, reasoningEffort)
    },
    defaultSelection: () => defaultSelection(ctx),
  })), 'prompt: API')
}
