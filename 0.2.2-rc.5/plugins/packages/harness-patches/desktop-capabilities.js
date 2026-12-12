const desktop = JSON.stringify({ name: '', available: false, fileManager: null })

export const inject = ['connection']

export function apply(ctx) {
  // RC exposes the API request waterfall through Connection. The separate
  // /open-in-app/apps endpoint remains owned by the official WebServer route.
  ctx.on('connection/request', async (request, response, next) => {
    if (request.method !== 'GET' || request.url !== '/api/present.host' || request.socket?.destroyed) return next()

    const { peer } = ctx.connection.admit(request)
    if (peer?.principal.kind !== 'dshAccount' || peer.signal.aborted) return next()

    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
    })
    response.end(desktop)
  })
}
