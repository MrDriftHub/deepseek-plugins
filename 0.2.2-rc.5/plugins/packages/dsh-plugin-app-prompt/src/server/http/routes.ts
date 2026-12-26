import { promptFailure, type PromptAudit } from '../audit.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ModelSelection } from '../../contracts/composer.js'
import type { SystemSettings } from '../system/settings.js'
import type { OptimizationSettings } from '../optimization/settings.js'
import type { RouteConfig } from '../optimization/config.js'
import type { StreamFn } from '../optimization/generate.js'
import type { Capability, RequestAuthority } from '../access/authorize.js'
import { handleConfig, handleModelCall } from '../routes/composer.js'
import { handleOptimization } from '../routes/optimization.js'
import { handleSystem } from '../routes/system.js'
import { failFromError, failure } from './protocol.js'
import { rejectUntrustedRequest } from './guard.js'

/** The route shape accepted by the Host web server. */
export interface WebRoute {
  kind: 'exact' | 'prefix'
  path: string
  auth?: 'anonymous'
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
}

export interface RouteDeps {
  readonly prefix: string
  readonly signal: AbortSignal
  readonly config: () => RouteConfig
  readonly stream: StreamFn
  readonly system: SystemSettings
  readonly optimization: OptimizationSettings
  audit?(req: IncomingMessage, res: ServerResponse, section: Action, event: PromptAudit): void
  authorize(req: IncomingMessage, capability: Capability): RequestAuthority
  selection(): ModelSelection | undefined
  defaultSelection(): ModelSelection | undefined
}

/** The endpoint a request addressed. */
type Action = 'ordinary' | 'workspace' | 'config' | 'enhance' | 'suggest' | 'settings'

/** Resolve which endpoint the request path names, or undefined when it is foreign. */
function actionOf(req: IncomingMessage, prefix: string): Action | undefined {
  const pathname = new URL(req.url ?? '/', 'http://plugin.invalid').pathname
  if (!pathname.startsWith(prefix)) return undefined
  const rest = pathname.slice(prefix.length).replace(/\/+$/u, '')
  if (rest === '/system/ordinary') return 'ordinary'
  if (rest === '/system/workspace') return 'workspace'
  if (rest === '/config') return 'config'
  if (rest === '/enhance') return 'enhance'
  if (rest === '/suggest') return 'suggest'
  if (rest === '/settings') return 'settings'
  return undefined
}

/** Build the `/plugins/prompt` prefix route. */
export function enhancerRoute(deps: RouteDeps): WebRoute {
  return {
    kind: 'prefix',
    path: deps.prefix,
    auth: 'anonymous',
    handler: (req, res) => handle(deps, req, res),
  }
}

async function handle(deps: RouteDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (rejectUntrustedRequest(req, res)) return
  const action = actionOf(req, deps.prefix)
  if (action === undefined) {
    failure(res, 404, 'not_found', '未知的优化接口')
    return
  }
  const tracked = ((action === 'ordinary' || action === 'workspace') && req.method === 'PUT') ||
    (action === 'settings' && req.method === 'POST') || action === 'enhance' || action === 'suggest'
  const audit: PromptAudit = { requestData: { operation: action } }
  try {
    const capability = action === 'settings' ? 'prompt.settings.optimization'
      : action === 'ordinary' || action === 'workspace' ? 'prompt.settings.system'
      : 'system.self.access'
    const authority = deps.authorize(req, capability)
    audit.actorId = authority.actorId
    if (action === 'ordinary' || action === 'workspace') {
      await handleSystem(deps.system[action], authority, req, res, audit)
    } else if (action === 'config') {
      handleConfig(deps, req, res)
    } else if (action === 'settings') {
      await handleOptimization(deps.optimization, authority, req, res, audit)
    } else {
      await handleModelCall(deps, req, res, action, authority, audit)
    }
  } catch (error) {
    audit.responseData = { ...audit.responseData, ok: false, code: promptFailure(error) }
    failFromError(res, error)
  } finally {
    if (tracked) deps.audit?.(req, res, action, audit)
  }
}
