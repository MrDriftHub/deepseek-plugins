import { openMonitor } from './monitor/events.js'
import { openStore } from './storage/postgres.js'
import { ensure, EvaluationError } from './protocol.js'
import { Evaluation } from './service.js'
import { evaluationTool } from './tools.js'

export const name = 'ui-rag-eval'
const retrieval = 'rag.retrieval.v1'
export const inject = ['storageDomain', 'webServer', 'connection', 'userAuth', retrieval]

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
  return async (req, res) => {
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
      // RC WebServer routes must request admission through the connection service.
      const admission = ctx.connection.admit(req)
      ensure(!('rejection' in admission), admission?.rejection === 401 ? 401 : 403, 'denied')
      const { peer } = admission
      send(200, await execute(peer, req, controller.signal))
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
  if (rag?.version !== 1 || !rag.resolveDocuments || !rag.readChunks || !rag.listDocumentChunks || !rag.supportsContextChunks || typeof rag.resolveScope !== 'function')
    throw new Error('请先将同版本的知识库插件升级到 0.1.40 或更高版本')
  const domain = await openStore(ctx.storageDomain, ctx.get('postgresPersistence'))
  const app = new Evaluation(domain, ctx.get('userAuth'), rag, message => ctx.logger.warn(message),
    () => ({ llm: ctx.get('llm'), defaults: ctx.get('agentDefaultModel'), settings: ctx.get('globalModelSettings') }))
  ctx.effect(() => () => app.close(), 'ui-rag-eval: stop jobs and close storage')
  await app.runs.recover()
  const register = (path, execute) => ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path, handler: handler(ctx, execute),
  }), 'ui-rag-eval: ' + path)
  register('/api/ui-rag-monitor/events', await openMonitor(ctx, rag))
  register('/api/ui-rag-eval', async (peer, req, signal) => app.execute(peer, await read(req, signal), signal))
  ctx.inject(['tools', 'platform.sessionOwnership.v1'], active => {
    active.effect(() => active.tools.register(evaluationTool(active, app)), 'ui-rag-eval: peer-bound operations')
  })
}
