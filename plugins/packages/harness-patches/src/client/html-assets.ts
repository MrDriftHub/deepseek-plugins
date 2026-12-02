import DOMPurify from 'dompurify'

const MAX_ASSET = 4 * 1024 * 1024
const MAX_TOTAL = 32 * 1024 * 1024
const MAX_FILES = 64
const decoder = new TextDecoder('utf-8', { fatal: true })
const staticPolicy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"

type Kind = 'script' | 'stylesheet' | 'image'
interface Asset { kind: Kind; reference: string; value: string }
interface AssetPath { path: string; base: 'document' | 'workspace' }
export type ReadAsset = (target: AssetPath, signal: AbortSignal) => Promise<Uint8Array>

function base64(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let index = 0; index < bytes.length; index += 0x8000) {
    parts.push(String.fromCharCode(...bytes.subarray(index, index + 0x8000)))
  }
  return btoa(parts.join(''))
}

/** A literal leading slash on an image is a workspace URL. Only relative paths reach the file provider. */
function assetPath(reference: string, allowWorkspaceRoot: boolean): AssetPath | undefined {
  const raw = reference.trim().split(/[?#]/u, 1)[0]!
  const rooted = raw.startsWith('/')
  if (rooted && (!allowWorkspaceRoot || raw.startsWith('//'))) return
  try {
    const path = decodeURIComponent(rooted ? raw.slice(1) : raw)
    if (!path || /^(?:[a-z][a-z\d+.-]*:|\/)/iu.test(path) || /[\\\x00-\x1f\x7f]/u.test(path)) return
    if (!rooted) return { path, base: 'document' }
    // Normalize dot segments inside the virtual root; never send a path above it or a drive/scheme prefix.
    const segments: string[] = []
    for (const part of path.split('/')) {
      if (!part || part === '.') continue
      if (part === '..') {
        if (!segments.length) return
        segments.pop()
      } else segments.push(part)
    }
    const normalized = segments.join('/')
    if (normalized && !/^[a-z][a-z\d+.-]*:/iu.test(normalized)) return { path: normalized, base: 'workspace' }
  } catch { /* Invalid URL encodings do not identify a workspace file. */ }
}

function assetKind(element: Element, path: string): Kind | undefined {
  if (element.localName === 'img' && /\.(?:png|jpe?g|gif|webp)$/iu.test(path)) return 'image'
  if (element.localName === 'script' && /\.js$/iu.test(path) &&
    ['', 'text/javascript', 'application/javascript'].includes(element.getAttribute('type')?.trim().toLowerCase() ?? '')) return 'script'
  if (element.localName === 'link' && /\.css$/iu.test(path) && /(?:^|\s)stylesheet(?:\s|$)/iu.test(element.getAttribute('rel') ?? '')) return 'stylesheet'
}

/** Only recognizable raster files are placed in image attributes. */
function imageMime(bytes: Uint8Array): string | undefined {
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return 'image/png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  const header = String.fromCharCode(...bytes.subarray(0, 12))
  if (header.startsWith('GIF87a') || header.startsWith('GIF89a')) return 'image/gif'
  if (header.startsWith('RIFF') && header.slice(8) === 'WEBP') return 'image/webp'
}

/** Discover dependencies in an inert template. No authored DOM is mounted in the application. */
async function readAssets(html: string, size: number, interactive: boolean, read: ReadAsset, signal: AbortSignal): Promise<Asset[]> {
  const template = document.createElement('template')
  template.innerHTML = html
  if (template.content.querySelector('base[href]')) return []
  const assets: Asset[] = []
  const seen = new Set<string>()
  // Preserve the built-in interactive script and stylesheet budget before considering images.
  const selectors = interactive ? ['script[src],link[href]', 'img[src]'] : ['img[src]']
  for (const selector of selectors) {
    for (const element of template.content.querySelectorAll(selector)) {
      const reference = element.getAttribute(element.localName === 'link' ? 'href' : 'src')!
      const target = assetPath(reference, element.localName === 'img')
      if (!target) continue
      const kind = assetKind(element, target.path)
      if (!kind) continue
      const key = `${kind}:${reference}`
      if (seen.has(key)) continue
      if (seen.size >= MAX_FILES && kind === 'image') break
      if (seen.size >= MAX_FILES) throw new Error('HTML dependency count exceeds the preview limit')
      seen.add(key)
      signal.throwIfAborted()
      try {
        const bytes = await read(target, signal)
        signal.throwIfAborted()
        if (bytes.byteLength > MAX_ASSET || size + bytes.byteLength > MAX_TOTAL) throw new Error('HTML dependency exceeds the preview limit')
        size += bytes.byteLength
        if (kind === 'image') {
          const mime = imageMime(bytes)
          assets.push({ kind, reference, value: mime ? `data:${mime};base64,${base64(bytes)}` : 'data:,' })
        } else {
          assets.push({ kind, reference, value: decoder.decode(bytes) })
        }
      } catch (error) {
        signal.throwIfAborted()
        if (kind !== 'image') throw error
        // A missing or inaccessible illustration must not hide the rest of the report.
        assets.push({ kind, reference, value: 'data:,' })
      }
    }
  }
  return assets
}

function staticDocument(html: string, assets: Asset[]): string {
  const clean = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true, RETURN_DOM: true,
    FORBID_TAGS: ['noscript', 'base', 'link', 'meta', 'iframe', 'frame', 'object', 'embed', 'set', 'animate', 'animateMotion', 'animateTransform'],
    FORBID_ATTR: ['href', 'xlink:href'],
  }) as HTMLElement
  const urls = new Map(assets.map(asset => [asset.reference, asset.value]))
  let imageCharacters = 0
  for (const image of clean.querySelectorAll('img[src]')) {
    const value = urls.get(image.getAttribute('src')!)
    if (value === undefined) continue
    // Repeated references expand when a srcdoc is serialized.
    imageCharacters += value.length
    image.setAttribute('src', imageCharacters <= MAX_TOTAL * 4 / 3 ? value : 'data:,')
  }
  const meta = clean.ownerDocument.createElement('meta')
  meta.setAttribute('http-equiv', 'Content-Security-Policy')
  meta.setAttribute('content', staticPolicy)
  clean.querySelector('head')!.prepend(meta)
  return `<!doctype html>${clean.outerHTML}`
}

/** This function runs only inside the opaque sandbox and has no workspace reader. */
function installInteractive(bundle: { html: string; assets: Asset[] }) {
  let html = bundle.html
  if (bundle.assets.length) {
    const parsed = new DOMParser().parseFromString(html, 'text/html')
    const urls = new Map<string, string>()
    for (const asset of bundle.assets) {
      // Blob URLs must be minted in the frame's origin. Images may be referenced many times.
      let url: string
      if (asset.kind === 'image') {
        const comma = asset.value.indexOf(',')
        if (asset.value === 'data:,') url = 'data:,'
        else {
          const bytes = Uint8Array.from(atob(asset.value.slice(comma + 1)), c => c.charCodeAt(0))
          const type = asset.value.slice(5, asset.value.indexOf(';'))
          url = URL.createObjectURL(new Blob([bytes], { type }))
        }
      } else {
        url = URL.createObjectURL(new Blob([asset.value], { type: asset.kind === 'script' ? 'application/javascript' : 'text/css' }))
      }
      urls.set(`${asset.kind}:${asset.reference}`, url)
    }
    for (const element of parsed.querySelectorAll('script[src],link[rel~="stylesheet" i][href],img[src]')) {
      const kind = element.localName === 'img' ? 'image' : element.localName === 'link' ? 'stylesheet' : 'script'
      const attr = kind === 'stylesheet' ? 'href' : 'src'
      const url = urls.get(`${kind}:${element.getAttribute(attr)}`)
      if (url !== undefined) element.setAttribute(attr, url)
    }
    html = `<!doctype html>${parsed.documentElement.outerHTML}`
  }
  document.open()
  document.write(html)
  document.close()
}

export async function previewDocument(bytes: Uint8Array, interactive: boolean, read: ReadAsset, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  if (bytes.byteLength > MAX_TOTAL) throw new Error('HTML exceeds the preview limit')
  const html = decoder.decode(bytes)
  const assets = await readAssets(html, bytes.byteLength, interactive, read, signal)
  signal.throwIfAborted()
  if (!interactive) return staticDocument(html, assets)
  const payload = base64(new TextEncoder().encode(JSON.stringify({ html, assets })))
  return `<!doctype html><meta charset="utf-8"><script>(${installInteractive.toString()})(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('${payload}'),c=>c.charCodeAt(0)))))</script>`
}
