import { executeAudited, submit } from './audit.js'
import { openMonitor } from './monitor/events.js'
import { openStore } from './storage/repository.js'
import { ensure, EvaluationError } from './protocol.js'
import { permissions } from '../permissions.js'
import { Evaluation } from './service.js'

export const name = 'ui-rag-eval'
const retrieval = 'rag.retrieval'
export const inject = ['persistence.ragEvaluation', 'storageDomain', 'webServer', 'userAuth', retrieval]

async function read(req, signal) {
  ensure(req.method === 'POST', 405, 'invalid')
  let origin
  try { origin = new URL(req.headers.origin) } catch {}
  ensure(origin && ['https:', 'http:'].includes(origin.protocol) && origin.host === req.headers.host &&
    [undefined, 'same-origin', 'none'].includes(req.headers['sec-fetch-site']), 403, 'denied')
  ensure(req.headers['content-type']?.split(';')[0].trim() === 'application/json', 415, 'invalid')
  const max = 128 * 1024
  ensure(!(Number(req.headers['content-length']) > max), 413, 'invalid')
  const parts = []
  let size = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    signal.throwIfAborted()
    size += part.length
    ensure(size <= max, 413, 'invalid')
    parts.push(part)
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { throw new EvaluationError(400, 'invalid') }
}

function handler(ctx, execute) {
  return async (req, res, peer) => {
    const controller = new AbortController()
    const disconnect = () => { if (!res.writableEnded) controller.abort() }
    res.once('close', disconnect)
    const send = (status, data) => {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(JSON.stringify(data))
    }
    try {
      send(200, await execute(peer, req, controller.signal, res))
    } catch (error) {
      if (error instanceof EvaluationError) send(error.status, { error: error.code })
      else if ([401, 403, 404].includes(error?.status)) send(403, { error: 'denied' })
      else send(503, { error: 'unavailable' })
    } finally {
      res.off('close', disconnect)
    }
  }
}

export async function apply(ctx) {
  const rag = ctx.get(retrieval)
  const methods = ['getConfig', 'getLibrary', 'listLibraries', 'listDocuments', 'resolveScope',
    'resolveDocuments', 'readChunks', 'listDocumentChunks', 'search']
  if (!rag?.supportsContextChunks || methods.some(method => typeof rag[method] !== 'function'))
    throw new Error('知识库检索服务缺少测评所需的接口，请检查已加载的知识库插件')
  ctx.inject(['access.permissions'], active => {
    const registry = active.get('access.permissions')
    active.effect(() => registry.register(permissions))
  })
  const can = (peer, key) => ctx.get('access.authorize')?.can(peer, key) === true
  const domain = await openStore(ctx.get('persistence.ragEvaluation'))
  const app = new Evaluation(domain, ctx.get('userAuth'), rag, message => ctx.logger.warn(message),
    () => ({ llm: ctx.get('llm'), defaults: ctx.get('agentDefaultModel'), settings: ctx.get('globalModelSettings') }), can, event => submit(ctx, event))
  ctx.effect(() => () => app.close(), 'ui-rag-eval: stop jobs and close storage')
  await app.runs.recover()
  const register = (path, execute) => ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path, auth: 'required', handler: handler(ctx, execute),
  }), 'ui-rag-eval: ' + path)
  register('/api/ui-rag-monitor/events', await openMonitor(ctx, rag, can))
  register('/api/ui-rag-eval', async (peer, req, signal, res) => {
    const input = await read(req, signal)
    return executeAudited(ctx, app, peer, req, res, input, signal)
  })
}
