const capabilities = new Map([
  ['/open-in-app/apps', JSON.stringify({ apps: [] })],
  ['/api/present.host', JSON.stringify({ name: '', available: false, fileManager: null })],
])

export const inject = ['webServer']

export function apply(ctx) {
  ctx.on('webserver/request', async (request, response, next) => {
    const body = capabilities.get(request.url)
    if (request.method !== 'GET' || body === undefined) return next()

    // The official endpoints describe the server desktop. An admitted Web
    // account has no desktop to report. Keep authorization on the same event
    // as WebServer and let every other request follow the original handler.
    const admission = ctx.bail(ctx.webServer, 'webserver/authorize', {
      headers: request.headers,
      method: request.method,
      url: new URL(request.url, 'http://x'),
      transport: 'http',
      socket: request.socket,
    }, 'required')
    if (admission?.kind !== 'allow' || admission.peer?.principal.kind !== 'dshAccount'
      || admission.peer.signal.aborted || request.socket?.destroyed) return next()

    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
    })
    response.end(body)
  })
}
