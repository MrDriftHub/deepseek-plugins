import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { PeerScope } from '@deepseek-ai/dsh-client-connection'
import { REMOTE_STREAM_MUX_PATH } from '@deepseek-ai/dsh-api-gateway/stream-protocol'
import type { ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { authentication } from './authentication.js'

export const name = 'dsh-account-webserver'
export const inject = ['webServer']

const MUX_CLOSE_GRACE_MS = 1000

/** Only the published plugin HTTP namespace gains account admission. */
function pluginRequest(url: string): boolean {
  const path = new URL(url, 'http://dsh.invalid').pathname
  return path === '/plugins' || path.startsWith('/plugins/')
}

/** Keep a still-open response or upgraded socket within its admitted login lifetime. */
function closeOnRevocation(peer: PeerScope, target: ServerResponse | Duplex, finished: boolean, graceMs = 0): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = (): void => {
    if (graceMs === 0) target.destroy()
    else timer = setTimeout(() => { target.destroy() }, graceMs).unref()
  }
  const cleanup = (): void => {
    clearTimeout(timer)
    peer.signal.removeEventListener('abort', close)
    target.off('close', cleanup)
    if (finished) target.off('finish', cleanup)
  }
  peer.signal.addEventListener('abort', close, { once: true })
  target.once('close', cleanup)
  if (finished) target.once('finish', cleanup)
  if (peer.signal.aborted) close()
}

/** Admit account Peers through the official WebServer before dispatching its routes. */
export function apply(ctx: Context): void {
  ctx.on('webserver/authorize', (request, policy) => {
    const auth = authentication(ctx)
    if (auth === undefined || auth.admitNative === undefined) return { kind: 'deny', status: 503 }
    const facts = { ...request, url: request.url.href }
    if (auth.webOrigin?.(facts) === undefined) return { kind: 'deny', status: 403 }
    if (policy === 'anonymous' && !pluginRequest(facts.url)) return { kind: 'allow' }
    const admission = auth.admitNative(facts)
    return 'peer' in admission ? { kind: 'allow', peer: admission.peer } : { kind: 'deny', status: admission.rejection }
  })

  ctx.on('webserver/request', async (request, response, next) => {
    if (pluginRequest(request.url ?? '/')) {
      const admission = authentication(ctx)?.admitNative?.(request)
      if (admission !== undefined && 'peer' in admission) closeOnRevocation(admission.peer, response, true)
    }
    await next()
  })

  ctx.on('webserver/upgrade', async (request, socket, _head, peer, next) => {
    const path = new URL(request.url ?? '/', 'http://dsh.invalid').pathname
    if (peer !== undefined && (path === REMOTE_STREAM_MUX_PATH || pluginRequest(path))) {
      // The Gateway sends the graceful Close frame. Bound cleanup if a client never answers it.
      closeOnRevocation(peer, socket, false, path === REMOTE_STREAM_MUX_PATH ? MUX_CLOSE_GRACE_MS : 0)
    }
    await next()
  })
}
