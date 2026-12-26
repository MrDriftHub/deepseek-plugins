import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const inject = ['webServer']

const appearance = JSON.parse(readFileSync(new URL('./appearance.json', import.meta.url), 'utf8'))
const manifestColor = appearance.background?.color ?? appearance.colors.surface
const title = appearance.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const manifest = Buffer.from(JSON.stringify({
  name: appearance.name, short_name: appearance.name, start_url: '/', scope: '/', display: 'standalone',
  background_color: manifestColor, theme_color: manifestColor,
  icons: [
    { src: '/fangxu/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/fangxu/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: appearance.icon, sizes: 'any', type: 'image/svg+xml' },
  ],
}))

// The login page loads before account admission. No directory, request path or
// settings value is ever used to resolve a file outside this fixed list.
const resources = [
  ['icon.svg', 'image/svg+xml'],
  ['landscape.png', 'image/png'],
  ['landscape-motion.webp', 'image/webp'],
  ['peaks.png', 'image/png'],
  ['peaks-motion.webp', 'image/webp'],
  ['icon-192.png', 'image/png'],
  ['icon-512.png', 'image/png'],
  ['apple-touch-icon.png', 'image/png'],
  ['manifest.webmanifest', 'application/manifest+json'],
]

// tapIndex runs after the structured rows have been rendered. Skip embedded
// scripts, styles and comments, even when they contain HTML-looking strings.
const shellTags = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/head>[\s\S]*|<title>(?:DeepSeek Harness|DSH Local Build)<\/title>|<(?:link|meta)\b[^>]*>/gi
function brandIndex(html) {
  return html.replace(shellTags, tag => {
    if (/^<title>/i.test(tag)) return `<title>${title}</title>`
    if (/^<meta\b/i.test(tag) && /\sname="apple-mobile-web-app-title"/i.test(tag)) {
      return tag.replace('content="DSH"', () => `content="${title}"`)
    }
    if (!/^<link\b/i.test(tag)) return tag
    return tag
      .replace(/ href="(?:\.?\/)?favicon(?:-dark)?\.svg"/, ' href="/fangxu/icon.svg"')
      .replace(/ href="(?:\.?\/)?(apple-touch-icon\.png|manifest\.webmanifest)"/, ' href="/fangxu/$1"')
  })
}

export function apply(ctx) {
  for (const [file, type] of resources) {
    const path = `/fangxu/${file}`
    const body = file === 'manifest.webmanifest' ? manifest
      : readFileSync(new URL(file === 'icon.svg' ? './icon.svg' : `./public/${file}`, import.meta.url))
    const headers = {
      'content-type': type,
      'cache-control': 'no-cache',
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      etag: `W/"${createHash('sha256').update(body).digest('base64url')}"`,
    }
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact', path, auth: 'anonymous',
      async resource(request) {
        if (request.headers.get('if-none-match') === headers.etag) {
          return new Response(null, { status: 304, headers })
        }
        return new Response(request.method === 'HEAD' ? null : body, {
          headers: { ...headers, 'content-length': String(body.length) },
        })
      },
    }), `ui-brand: ${path}`)
  }
  // The account service owns the page and validates appearance data. No
  // auth dependency, form access or client code runs before sign-in.
  const { version, name, icon, touchIcon, colors, background, visual, providers } = appearance
  ctx.on('user-auth/brand', put => put({ version, name, icon, touchIcon }))
  if (background) ctx.on('user-auth/background', put => put({ version, ...background }))
  ctx.on('user-auth/palette', put => put({ version, colors: { ...colors } }))
  if (visual) ctx.on('user-auth/visual', put => put({ version, ...visual }))
  if (providers) ctx.on('user-auth/providers', put => put({ version, items: structuredClone(providers) }))
  ctx.effect(() => ctx.webServer.tapIndex(brandIndex), 'ui-brand: Web shell metadata')
}
