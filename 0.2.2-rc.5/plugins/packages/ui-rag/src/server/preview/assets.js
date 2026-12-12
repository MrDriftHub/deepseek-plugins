import { readFile } from 'node:fs/promises'

const local = new URL('./reader/', import.meta.url)
const pdf = new URL('./', import.meta.resolve('pdfjs-dist/package.json'))
const assets = new Map([
  ['reader.html', [local, 'reader.html', 'text/html; charset=utf-8']],
  ['search.js', [local, 'search.js', 'text/javascript']],
  ['reader.js', [local, 'reader.js', 'text/javascript']],
  ['reader.css', [local, 'reader.css', 'text/css']],
  ['pdf.mjs', [pdf, 'legacy/build/pdf.min.mjs', 'text/javascript']],
  ['pdf.worker.mjs', [pdf, 'legacy/build/pdf.worker.min.mjs', 'text/javascript']],
])
export function readerPreference(ctx) {
  const settings = ctx.get('settings')?.describe({ redactSecrets: true })
  const preference = settings?.find(entry => entry.ns === 'ui-theme')?.value?.preference
  return preference === 'light' || preference === 'dark' ? preference : 'system'
}

export async function serveReader(res, name, preference = 'system') {
  const entry = assets.get(name) || (/^(?:cmaps|standard_fonts|wasm)\/[A-Za-z0-9_-]+\.(?:bcmap|pfb|ttf|wasm|js)$/.test(name)
    ? [pdf, name, name.endsWith('.wasm') ? 'application/wasm' : name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'] : null)
  if (!entry) return false
  const [root, path, type] = entry
  let content = await readFile(new URL(path, root))
  if (name === 'reader.html') content = content.toString().replace('data-theme="system"', `data-theme="${preference}"`)
  res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'same-origin', 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"})
  res.end(content)
  return true
}
