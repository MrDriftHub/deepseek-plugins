import type { IncomingMessage } from 'node:http'
import type { Context } from '../../contracts/runtime.js'
import { HttpError } from '../http/error.js'

interface Identity {
  readonly user: { readonly id: string }
  readonly session: { readonly id: string }
  readonly authorization: { readonly role: string; readonly version: number; readonly capabilities: readonly string[] }
}

interface UserAuth {
  identityOf(peer: Peer): Identity | undefined
}

interface Peer {
  readonly principal: { readonly kind: string }
  readonly signal: AbortSignal
}

interface Connection {
  // DSH owns the authenticated peer across requests.
  admit(request: IncomingMessage):
    | { readonly rejection: 401 | 403 | 503 }
    | { readonly peer: Peer }
}

export type Capability = 'system.self.access' | 'prompt.settings.system' | 'prompt.settings.optimization'

export interface RequestAuthority {
  readonly actorId?: string
  readonly signal: AbortSignal
  check(): void
}

export function authorize(ctx: Context, req: IncomingMessage, capability: Capability): RequestAuthority {
  const connection = ctx.get('connection') as Connection | undefined
  if (!connection) throw new HttpError(503, 'auth_unavailable', '认证服务暂未就绪')
  const admission = connection.admit(req)
  if ('rejection' in admission) {
    if (admission.rejection === 503) throw new HttpError(503, 'auth_unavailable', '认证服务暂未就绪')
    if (admission.rejection === 403) throw new HttpError(403, 'forbidden', '无法验证请求来源')
    throw new HttpError(401, 'authentication_required', '请登录后使用提示词优化')
  }
  const { peer } = admission
  let expected: { userId: string; sessionId: string; version: number } | undefined
  const check = () => {
    peer.signal.throwIfAborted()
    const authority = ctx.get('userAuth') as UserAuth | undefined
    const identity = peer.principal.kind === 'dshAccount' ? authority?.identityOf(peer) : undefined
    if (!identity) throw new HttpError(401, 'authentication_required', '请登录后使用提示词优化')
    const access = ctx.get('access.authorize') as { can(peer: unknown, key: string): boolean } | undefined
    const settings = capability !== 'system.self.access'
    if (!identity.authorization.capabilities.includes('system.self.access')
      || (settings && (!access?.can(peer, 'prompt.settings') || !access.can(peer, capability)))
      || (expected && (identity.user.id !== expected.userId || identity.session.id !== expected.sessionId
        || identity.authorization.version !== expected.version))) {
      throw new HttpError(403, 'forbidden', '当前账号无权执行此操作')
    }
    expected ??= { userId: identity.user.id, sessionId: identity.session.id, version: identity.authorization.version }
  }
  check()
  return { check, signal: peer.signal, actorId: expected?.userId }
}
