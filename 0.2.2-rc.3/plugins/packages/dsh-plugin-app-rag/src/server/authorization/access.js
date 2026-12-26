import { requireValue } from '../contracts/state.js'

export function account(ctx, peer, permission = 'system.self.access') {
  requireValue(peer?.signal instanceof AbortSignal && !peer.signal.aborted && peer.principal?.kind === 'dshAccount', 401, '请登录')
  const identity = ctx.get('userAuth')?.identityOf(peer)
  requireValue(identity, 401, '登录已失效')
  requireValue(
    identity.authorization.capabilities.includes(permission) &&
      (permission === 'system.self.access' || identity.authorization.role === 'admin'),
    403,
    '当前账号没有操作权限',
  )
  return {
    id: identity.user.id,
    name: identity.user.displayName || identity.user.username || identity.user.id,
    session: identity.session.id,
    version: identity.authorization.version,
  }
}

// Host services accept only an admitted Peer, never a caller-supplied account ID.
export function access(ctx, service, peer, permission, cancelled) {
  const actor = account(ctx, peer, permission)
  const signals = [service.signal, peer.signal, AbortSignal.timeout(120000)]
  if (cancelled !== undefined) {
    requireValue(cancelled instanceof AbortSignal, 400, '无效的取消信号')
    signals.push(cancelled)
  }
  const signal = AbortSignal.any(signals)
  signal.throwIfAborted()
  const check = () => {
    signal.throwIfAborted()
    const current = account(ctx, peer, permission)
    requireValue(
      current.id === actor.id && current.session === actor.session && current.version === actor.version,
      403,
      '账号权限已变更',
    )
  }
  return { actor, check, signal }
}
