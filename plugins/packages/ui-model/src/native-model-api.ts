/** Native same-origin settings API backed by the authenticated DSH Connection. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { ConfigurationError, object } from './contracts.js'
import type { GlobalModelSettings } from './global-model-settings.js'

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

type Admission = { readonly rejection: 401 | 403 }
  | { readonly peer: PeerScope; release(): Promise<void> }

interface AccountConnection {
  admitConnection(request: IncomingMessage): Admission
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

export function registerNativeModelApi(ctx: Context, origin: URL, settings: GlobalModelSettings): void {
  const lifetime = new AbortController()
  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const disconnect = new AbortController()
    const onClose = () => { if (!response.writableEnded) disconnect.abort() }
    response.once('close', onClose)
    let release: (() => Promise<void>) | undefined
    try {
      const url = request.url
      const read = request.method === 'GET' && url === settingsPath
      const save = request.method === 'POST' && url === settingsPath
      const action = request.method === 'POST' && url === actionPath
      if (!read && !save && !action) throw fault('METHOD_NOT_ALLOWED', 405)
      const pageOrigin = header(request, 'origin')
      const site = header(request, 'sec-fetch-site')
      if (header(request, 'host') !== origin.host || (!read && pageOrigin !== origin.origin)
        || (pageOrigin !== undefined && pageOrigin !== origin.origin)
        || (site !== undefined && site !== 'same-origin' && site !== 'none')) {
        throw fault('FORBIDDEN', 403)
      }
      const connection = ctx.get('connection') as AccountConnection
      const admission = connection.admitConnection(request)
      if ('rejection' in admission) throw fault(admission.rejection === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN', admission.rejection)
      const { peer } = admission
      release = () => admission.release()
      const authorize = () => {
        const auth = ctx.get('userAuth') as AccountAuthority
        const identity = auth.identityOf(peer)
        if (String(peer.principal.kind) !== 'dshAccount' || peer.signal.aborted || !identity) throw fault('UNAUTHENTICATED', 401)
        if (identity.authorization.role !== 'admin'
          || !identity.authorization.capabilities.includes(read ? 'platform.settings.read' : 'platform.settings.write')) {
          throw fault('PLATFORM_ADMIN_REQUIRED', 403)
        }
        return identity
      }
      const actor = authorize()
      const revalidate = () => {
        const current = authorize()
        if (current.user.id !== actor.user.id || current.session.id !== actor.session.id
          || current.authorization.version !== actor.authorization.version) throw fault('FORBIDDEN', 403)
      }
      const signal = AbortSignal.any([peer.signal, lifetime.signal, disconnect.signal, AbortSignal.timeout(90_000)])
      if (read) {
        signal.throwIfAborted()
        send(response, 200, settings.read())
        return
      }
      const input = await readBody(request, signal)
      const keys = action ? ['action', 'input', 'revision'] : ['input', 'revision']
      if (!object(input) || Object.keys(input).some(key => !keys.includes(key))) throw fault('CONFIGURATION_INVALID')
      const { revision, action: operation } = input
      if (typeof revision !== 'string' || !/^(?:0|[0-9a-f]{32})$/.test(revision)) throw fault('CONFIGURATION_INVALID')
      revalidate()
      let result: unknown
      if (save) result = await settings.save(revision, input.input, signal, revalidate)
      else {
        if (typeof operation !== 'string' || operation.length > 80) throw fault('CONFIGURATION_INVALID')
        result = { value: await settings.action(revision, operation, input.input, signal) }
      }
      revalidate()
      send(response, 200, result)
    } catch (error) {
      if (response.destroyed) return
      if (!request.complete) response.setHeader('connection', 'close')
      // Settings and this HTTP adapter can be loaded as separate published modules.
      if (error instanceof Error && error.name === 'ConfigurationError'
        && 'code' in error && typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,95}$/.test(error.code)) {
        const status = 'status' in error && typeof error.status === 'number' && Number.isInteger(error.status)
          && error.status >= 400 && error.status < 600 ? error.status : 400
        send(response, status, { error: { code: error.code } })
      } else send(response, 503, { error: { code: 'MODEL_SETTINGS_UNAVAILABLE' } })
    } finally {
      response.off('close', onClose)
      await release?.()
    }
  }
  ctx.effect(function* () {
    yield () => lifetime.abort()
    yield ctx.webServer.register({ kind: 'exact', path: settingsPath, handler: handle })
    yield ctx.webServer.register({ kind: 'exact', path: actionPath, handler: handle })
  }, 'models: native authenticated configuration requests')
}
