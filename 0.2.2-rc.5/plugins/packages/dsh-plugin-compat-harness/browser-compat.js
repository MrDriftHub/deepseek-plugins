import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { gunzip, gunzipSync } from 'node:zlib'
const script = readFileSync(new URL('./src/browser-compat.js', import.meta.url), 'utf8')
if (/<\/script/i.test(script)) throw new Error('Invalid inline browser compatibility script')

const originalEntry = 'index-Ciz7DZxv.js'
const loaderEntry = 'index-Ciz7DZxv.compat-loader.js'
const syntaxProbe = 'index-Ciz7DZxv.compat-probe.js'
const legacyEntry = 'index-Ciz7DZxv.chrome92.js'
const chromium92 = /\b(?:HeadlessChrome|Chrome|Chromium)\/92\./
const terminalId = '@deepseek-ai/dsh-client-ui-sidebar-terminal'
const terminalBase = 'plugins/terminal-chrome92'
// An older browser may already have the original immutable chunk for a year.
// The module loader derives lazy URLs from the individual row, not the batch.
const loader = `if (${chromium92}.test(navigator.userAgent)) {
  const row = globalThis.__DSH_BOOT__?.entries?.find(item => item.id === '${terminalId}')
  if (row?.url.startsWith('plugins/??')) row.url = row.url.replace('plugins/??', '${terminalBase}/??')
}
const entry = await import('./${syntaxProbe}').then(
  () => './${originalEntry}',
  error => { if (error instanceof SyntaxError) return './${legacyEntry}'; throw error }
)
await import(entry)
`

const unzip = promisify(gunzip)

// The Host must admit the original package, chunk and revision before we serve
// the matching compiled script. These routes never handle documents or PTY data.
function registerChunk(ctx, id, chunk) {
  const path = `/plugins/${id}/client.${chunk}.js`
  const compiled = new URL(`./lib/client.${chunk}.chrome92.js.gz`, import.meta.url)
  const route = {
    kind: 'exact',
    path,
    auth: 'required',
    async resource(request) {
      const legacy = (request.method === 'GET' || request.method === 'HEAD')
        && chromium92.test(request.headers.get('user-agent') ?? '')
      const upstream = await ctx.clientModules.fetchBundle(legacy ? new Request(request, { method: 'HEAD' }) : request)
      if (!upstream.ok) return upstream
      const headers = new Headers(upstream.headers)
      headers.append('vary', 'User-Agent')
      if (!legacy) return new Response(upstream.body, { headers })
      headers.set('cache-control', 'no-store')
      const body = request.method === 'HEAD' ? null : await unzip(await readFile(compiled))
      return new Response(body, { headers })
    },
  }
  ctx.effect(() => ctx.webServer.register(route), `browser-compat: Chromium 92 ${chunk}`)
  return route
}

export function apply(ctx) {
  registerChunk(ctx, '@deepseek-ai/dsh-client-ui-sidebar-documentpreview', 'pdf')
  const terminal = registerChunk(ctx, terminalId, 'terminal')
  // Only the terminal's entry and lazy chunk have an alias. Keep the original
  // revision intact for fetchBundle, including on an individual entry reload.
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: `/${terminalBase}`,
    auth: 'required',
    async resource(request) {
      const url = new URL(request.url)
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
      if (url.pathname === `/${terminalBase}/${terminalId}/client.terminal.js`) {
        url.pathname = terminal.path
        return terminal.resource(new Request(url, request))
      }
      if (url.pathname === `/${terminalBase}/` && url.search.startsWith(`??${terminalId}/client.js&rev=`)) {
        url.pathname = '/plugins/'
        return ctx.clientModules.fetchBundle(new Request(url, request))
      }
      return new Response(null, { status: 404 })
    },
  }), 'browser-compat: terminal cache namespace')

  const legacySource = gunzipSync(readFileSync(new URL(`./compat/${legacyEntry}.gz`, import.meta.url)))
  const resources = [
    [loaderEntry, loader],
    [syntaxProbe, 'class StaticBlockProbe { static {} }\n'],
    [legacyEntry, legacySource],
  ]
  for (const [name, body] of resources) {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: `/assets/${name}`,
      auth: 'anonymous',
      async resource(request) {
        return new Response(request.method === 'HEAD' ? null : body, {
          headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' },
        })
      },
    }), `browser-compat: ${name}`)
  }

  // Keep every URL beside the original entry so its existing imports resolve unchanged.
  ctx.effect(() => ctx.webServer.tapIndex(html => html.replace(
    /<script\b(?=[^>]*\stype="module"(?:\s|>))[^>]*>/gi,
    tag => tag.replace(` src="./assets/${originalEntry}"`, ` src="./assets/${loaderEntry}"`),
  )), 'browser-compat: Workbench entry')

  ctx.on('webserver/index-inject', table => {
    // Run before Workbench creates its boot promise.
    table.push({ kind: 'script', placement: 'head', text: script })
  })
}

export const inject = ['webServer', 'clientModules']
