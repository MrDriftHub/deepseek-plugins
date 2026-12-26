function json(res, status, value) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  res.end(JSON.stringify(value))
}

// Only send the caller's effective keys. No role names, directory or account data on this stream.
export function watch(access, listeners, req, res, peer) {
  if (req.method !== 'GET') return json(res, 405, { error: 'method' })
  if (!access.identify(peer)) return json(res, 403, { error: 'denied' })
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' })
  const end = () => {
    listeners.delete(refresh)
    peer.signal.removeEventListener('abort', end)
    clearInterval(heartbeat)
    if (!res.writableEnded && !res.destroyed) res.end()
  }
  let previous
  const refresh = kind => {
    if (!access.identify(peer)) return end()
    const keys = access.grants(peer).sort()
    const signature = JSON.stringify([keys, access.scopeSignature(peer)])
    if (signature !== previous) {
      previous = signature
      if (!res.write('data: ' + JSON.stringify(keys) + '\n\n')) return end()
      // The authority subscription already resets and refetches the active view.
      return
    }
    if (!kind) return
    const tabs = ['accounts.members', 'identity.org', 'roles.view'].filter(key =>
      keys.includes('accounts.view') && keys.includes(key) && (kind !== 'registration' || key === 'accounts.members')
        && (kind !== 'catalog' || key === 'roles.view'))
    if (tabs.length && !res.write('event: management\ndata: ' + JSON.stringify(tabs) + '\n\n')) end()
  }
  const heartbeat = setInterval(() => {
    if (!access.identify(peer) || !res.write(': keepalive\n\n')) end()
  }, 25000).unref()
  peer.signal.addEventListener('abort', end, { once: true })
  res.once('close', end)
  listeners.set(refresh, end)
  refresh()
}
