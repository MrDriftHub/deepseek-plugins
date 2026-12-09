import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { installLegacyAnchorLayout } from './browser-compat-layout.js'

const scripts = [
  readFileSync(new URL('./src/browser-compat.js', import.meta.url), 'utf8'),
  `(${installLegacyAnchorLayout.toString()})(window, document)`,
]
if (scripts.some(script => /<\/script/i.test(script))) throw new Error('Invalid inline browser compatibility script')

const originalEntry = 'index-BeE8uOOg.js'
const loaderEntry = 'index-BeE8uOOg.compat-loader.js'
const syntaxProbe = 'index-BeE8uOOg.compat-probe.js'
const legacyEntry = 'index-BeE8uOOg.chrome92.js'
const loader = `const entry = await import('./${syntaxProbe}').then(
  () => './${originalEntry}',
  error => { if (error instanceof SyntaxError) return './${legacyEntry}'; throw error }
)
await import(entry)
`

export function apply(ctx) {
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
    // Run the classic scripts before Workbench creates its boot promise and mounts menus.
    for (const text of scripts) table.push({ kind: 'script', placement: 'head', text })
  })
}

export const inject = ['webServer']
