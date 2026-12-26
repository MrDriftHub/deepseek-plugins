import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { object } from '../contracts/configuration.js'
import { DEEPSEEK_PROVIDER } from '../contracts/identity.js'
import type { GlobalModelSettings } from './global-model-settings.js'

const operations = new Map([
  ['listModels','models.list'], ['describe','models.describe'], ['discoverModels','models.discover'],
  ['probe','models.probe'], ['revealApiKey','models.reveal'],
])

// Do not walk arbitrary adapter settings. Header values, credential references,
// URLs containing userinfo, path tokens, queries and provider errors are private.
function label(value: unknown) {
  if (typeof value !== 'string' || value.length > 256 || /[\0-\x1f]|:\/\/|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w.-]{8,}|bearer\s|(?:password|token|api[-_ ]?key|secret)\s*[:=]/i.test(value)) return
  return value
}
function origin(value: unknown) {
  if (typeof value !== 'string') return
  const url = URL.parse(value)
  if (url && (url.protocol === 'http:' || url.protocol === 'https:')) return url.origin
}
function profile(value: unknown) {
  if (!object(value)) return {}
  const fields: Record<string, string | number | boolean> = {}
  for (const key of ['id','name','displayName','provider','api','kind','settingsNs','setupProtocol','model',
    'enabled','tools','thinking','reasoning','contextWindow','maxTokens','temperature','timeoutMs']) {
    const x = value[key]
    const safe = typeof x === 'boolean' || typeof x === 'number' ? x : label(x)
    if (safe !== undefined) fields[key] = safe
  }
  return { ...fields, origin:origin(value.baseURL), defaultOrigin:origin(value.defaultBaseURL) }
}
function group(value: unknown) {
  if (!object(value)) return {}
  return {
    ...profile(value),
    models:Array.isArray(value.models) ? value.models.map(profile) : undefined,
    modelOverrides:object(value.modelOverrides) ? Object.entries(value.modelOverrides)
      .map(([id, item]) => ({ id:label(id), settings:profile(item) })) : undefined,
  }
}

function configuration(value: unknown) {
  if (!object(value)) return
  const sections = object(value.sections) ? value.sections : {}
  const pi = sections['llm-pi-ai']
  const providers = object(pi) && object(pi.providers) ? pi.providers : {}
  const routes = Object.entries(providers).map(([provider, data]) => ({ provider:label(provider), settings:group(data) }))
  if (object(sections['llm-deepseek'])) routes.unshift({ provider:DEEPSEEK_PROVIDER, settings:group(sections['llm-deepseek']) })
  return { setupProvider:label(value.setupProvider), routes }
}
function view(value: unknown) {
  if (object(value)) return { revision:label(value.revision), configuration:configuration(value.values) }
}

function actionResponse(action: string, result: unknown) {
  if (!object(result)) return
  if (action === 'models.save' || action === 'models.delete' || action === 'models.read') return view(result)
  if (action === 'models.reveal') return { revealed:true }
  const value = result.value
  if (!object(value)) return
  if (action === 'models.probe') return { ready:value.ready === true }
  if (action === 'models.discover' && Array.isArray(value.models)) return { models:value.models.map(profile) }
  if (action === 'models.list' && Array.isArray(value.groups)) return { groups:value.groups.map(group) }
  if (action === 'models.describe') return {
    providers:Array.isArray(value.providers) ? value.providers.map(profile) : undefined,
    configurableProviders:Array.isArray(value.configurableProviders) ? value.configurableProviders.map(profile) : undefined,
  }
}

interface ModelAudit {
  action: string
  actorId?: string
  targetId?: string
  requestData: Record<string, unknown>
  beforeData?: unknown
  afterData?: unknown
  responseData?: unknown
  error?: string
}

/** Defer the status and outcome to the public service's finish/close observer. */
export function startModelAudit(ctx: Context, req: IncomingMessage, res: ServerResponse, action: string) {
  const entry: ModelAudit & {req:IncomingMessage; res:ServerResponse; targetType:string} =
    { req, res, action, targetType:'模型', requestData:{ method:req.method } }
  try {
    const service = ctx.get('monitoring.events') as { record(event: object): void | Promise<void> } | undefined
    if (!service) return
    void service.record(entry)?.catch(() => {})
  } catch { return }
  return {
    actor(id: string) { entry.actorId = id },
    request(operation: unknown, revision: string, input: unknown) {
      try {
        const save = entry.action === 'models.save'
        const command = object(input) ? input : {}
        const removed = object(command.removeModel) ? command.removeModel : undefined
        if (save && Object.hasOwn(command,'removeModel')) entry.action='models.delete'
        if (!save && typeof operation === 'string') entry.action=operations.get(operation) ?? 'models.request'
        const request = object(command.request) ? command.request : undefined
        const provider = label(removed?.provider ?? request?.provider ?? command.provider ?? command.setupProvider)
        entry.requestData = {
          revision, provider, model:label(removed?.id), settingsNs:label(command.settingsNs),
          request:request && profile(request), preferEndpoint:typeof command.preferEndpoint === 'boolean' ? command.preferEndpoint : undefined,
          configuration:command.sections !== undefined ? configuration(command) : undefined,
          suppliedKeys:object(command.secrets) ? Object.keys(command.secrets).length : undefined,
          removedKeys:Array.isArray(command.removedCredentials) ? command.removedCredentials.length : undefined,
          suppliedEndpointKey:request && typeof request.apiKey === 'string' && !!request.apiKey,
        }
      } catch { /* An untrusted draft must not affect model validation. */ }
    },
    before(settings: Pick<GlobalModelSettings, 'read'>, revision: string) {
      // Call only after reauthorization. save() serializes commits and
      // rejects stale revisions, so a different revision is not the predecessor.
      try {
        const current = settings.read()
        if (current.revision === revision) entry.beforeData = view(current)
      } catch { /* The authoritative save still reports its own error. */ }
    },
    complete(result: unknown) {
      try {
        // Identify an object only after the corresponding action succeeded.
        entry.targetId = label(entry.requestData.model ?? entry.requestData.provider)
        const data = actionResponse(entry.action, result)
        if (entry.action === 'models.save' || entry.action === 'models.delete') {
          entry.afterData = data
          entry.responseData = { saved:true, revision:object(result) ? label(result.revision) : undefined }
        } else entry.responseData = data
      } catch { /* No fallback to the raw response. */ }
    },
    failed(code: string) {
      entry.error = code
      entry.responseData = { error:{ code } }
    },
  }
}
