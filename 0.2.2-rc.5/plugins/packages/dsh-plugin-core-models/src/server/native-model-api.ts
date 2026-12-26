/** Native same-origin settings API backed by the authenticated WebServer Peer. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { startModelAudit } from './model-audit.js'
import { ConfigurationError, object } from '../contracts/configuration.js'
import type { DurableModelSettings, GlobalModelSettings } from './global-model-settings.js'

const settingsPath = '/system/api/models/v1'
const actionPath = settingsPath + '/action'
const maxBody = 4 * 1024 * 1024

interface ModelIdentity {
  readonly session: { readonly id: string }
  readonly user: { readonly id: string }
  readonly authorization: { readonly role: string; readonly version: number; readonly capabilities: readonly string[] }
}

interface AccountAuthority {
  identityOf(peer: PeerScope): ModelIdentity | undefined
}

function fault(code: string, status = 400) {
  return Object.assign(new ConfigurationError(code), { status })
}

function header(request: IncomingMessage, key: string): string | undefined {
  const value = request.headers[key]
  return typeof value === 'string' ? value : undefined
}

function send(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed || response.writableEnded) return
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(body))
}

async function readBody(request: IncomingMessage, signal: AbortSignal): Promise<unknown> {
  if (header(request, 'content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    throw fault('CONFIGURATION_INVALID', 415)
  }
  if (Number(header(request, 'content-length')) > maxBody) throw fault('CONFIGURATION_BODY_TOO_LARGE', 413)
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    signal.throwIfAborted()
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    length += bytes.byteLength
    if (length > maxBody) throw fault('CONFIGURATION_BODY_TOO_LARGE', 413)
    chunks.push(bytes)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw fault('CONFIGURATION_INVALID') }
}

export function registerNativeModelApi(ctx: Context, settings: GlobalModelSettings & Pick<DurableModelSettings, 'revealApiKey'>): void {
  const lifetime = new AbortController()
  const handle: (...args: [...Parameters<WebRoute['handler']>, peer?: PeerScope]) => Promise<void> = async (request, response, peer) => {
    const disconnect = new AbortController()
    const onClose = () => { if (!response.writableEnded) disconnect.abort() }
    response.once('close', onClose)
    const url = request.url
    const read = request.method === 'GET' && url === settingsPath
    const save = request.method === 'POST' && url === settingsPath
    const action = request.method === 'POST' && url === actionPath
    const audit = startModelAudit(ctx, request, response, read ? 'models.read' : save ? 'models.save' : 'models.request')
    try {
      if (!read && !save && !action) throw fault('METHOD_NOT_ALLOWED', 405)
      if (!read && request.headersDistinct.origin?.length !== 1) throw fault('FORBIDDEN', 403)
      if (peer === undefined) throw fault('UNAUTHENTICATED', 401)
      let reveal = false
      const authorize = () => {
        const auth = ctx.get('userAuth') as AccountAuthority
        const identity = auth.identityOf(peer)
        if (String(peer.principal.kind) !== 'dshAccount' || peer.signal.aborted || !identity) throw fault('UNAUTHENTICATED', 401)
        const access = ctx.get('access.authorize') as { can(peer: unknown, key: string): boolean } | undefined
        const { role, capabilities } = identity.authorization
        if (!access?.can(peer, 'models.manage') || !capabilities.includes('system.self.access')) throw fault('FORBIDDEN', 403)
        // A page grant can update credentials, but never grants access to saved plaintext.
        if (reveal && (role !== 'admin' || !capabilities.includes('platform.settings.read')
          || !capabilities.includes('platform.settings.write'))) {
          throw fault('PLATFORM_ADMIN_REQUIRED', 403)
        }
        return identity
      }
      const actor = authorize()
      audit?.actor(actor.user.id)
      const revalidate = () => {
        const current = authorize()
        if (current.user.id !== actor.user.id || current.session.id !== actor.session.id
          || current.authorization.version !== actor.authorization.version) throw fault('FORBIDDEN', 403)
      }
      const signal = AbortSignal.any([peer.signal, lifetime.signal, disconnect.signal, AbortSignal.timeout(90_000)])
      if (read) {
        signal.throwIfAborted()
        const result = settings.read()
        audit?.complete(result)
        send(response, 200, result)
        return
      }
      const input = await readBody(request, signal)
      const keys = action ? ['action', 'input', 'revision'] : ['input', 'revision']
      if (!object(input) || Object.keys(input).some(key => !keys.includes(key))) throw fault('CONFIGURATION_INVALID')
      const { revision, action: operation } = input
      if (typeof revision !== 'string' || !/^(?:0|[0-9a-f]{32})$/.test(revision)) throw fault('CONFIGURATION_INVALID')
      reveal = action && operation === 'revealApiKey'
      audit?.request(operation, revision, input.input)
      revalidate()
      let result: unknown
      if (save) {
        audit?.before(settings, revision)
        result = await settings.save(revision, input.input, signal, revalidate)
      } else if (reveal) result = { value: await settings.revealApiKey(revision, input.input, signal) }
      else {
        if (typeof operation !== 'string' || operation.length > 80) throw fault('CONFIGURATION_INVALID')
        result = { value: await settings.action(revision, operation, input.input, signal) }
      }
      audit?.complete(result)
      revalidate()
      send(response, 200, result)
    } catch (error) {
      if (response.destroyed) { audit?.failed('REQUEST_ABORTED'); return }
      if (!request.complete) response.setHeader('connection', 'close')
      // Settings and this HTTP adapter can be loaded as separate published modules.
      if (error instanceof Error && error.name === 'ConfigurationError'
        && 'code' in error && typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,95}$/.test(error.code)) {
        const status = 'status' in error && typeof error.status === 'number' && Number.isInteger(error.status)
          && error.status >= 400 && error.status < 600 ? error.status : 400
        audit?.failed(error.code)
        send(response, status, { error: { code: error.code } })
      } else {
        audit?.failed('MODEL_SETTINGS_UNAVAILABLE')
        send(response, 503, { error: { code: 'MODEL_SETTINGS_UNAVAILABLE' } })
      }
    } finally {
      response.off('close', onClose)
    }
  }
  ctx.effect(function* () {
    yield () => lifetime.abort()
    yield ctx.webServer.register({ kind: 'exact', path: settingsPath, handler: handle })
    yield ctx.webServer.register({ kind: 'exact', path: actionPath, handler: handle })
  }, 'models: native authenticated configuration requests')
}
