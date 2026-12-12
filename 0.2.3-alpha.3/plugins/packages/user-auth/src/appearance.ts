import type { Context } from '@deepseek-ai/cordis'

const tokens = {
  surface: '--dsw-alias-bg-layer-2', text: '--dsw-alias-label-primary',
  muted: '--dsw-alias-label-secondary', border: '--dsw-alias-border-l4',
  primary: '--dsw-alias-state-business-primary', hover: '--auth-hover', link: '--auth-link',
}

/** Independent declarative slots. Neither DOM nodes nor sign-in data cross this interface. */
export interface AccountSlotsV1 {
  brand: { version: 1, name: string, icon: string, touchIcon?: string }
  background: { version: 1, color?: string, src?: string }
  palette: { version: 1, colors: Partial<Record<keyof typeof tokens, string>> }
  providers: { version: 1, items: { id: string, label: string, icon?: string }[] }
  visual: { version: 1, type: 'none' }
    | { version: 1, type: 'image', src: string, motion?: 'none' | 'drift', still?: string, position?: number }
}

type Appearance = Partial<AccountSlotsV1>

function fields(value: unknown, keys: string[]): boolean {
  return !!value && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).every(key => keys.includes(key))
}
function isImage(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 256
    && !/^\/(?:auth|api|plugins|system)\//i.test(path)
    && /^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.(?:png|svg|webp|avif|jpe?g|ico|gif)$/i.test(path)
}
function name(value: unknown, max: number): boolean {
  return typeof value === 'string' && !!value.trim() && value.length <= max && !/[<>\p{Cc}\p{Cf}]/u.test(value)
}
const color = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const valid: { [K in keyof AccountSlotsV1]: (value: AccountSlotsV1[K]) => boolean } = {
  brand: v => fields(v, ['version', 'name', 'icon', 'touchIcon']) && name(v.name, 48)
    && isImage(v.icon) && (v.touchIcon === undefined || isImage(v.touchIcon)),
  background: v => fields(v, ['version', 'color', 'src']) && (v.color !== undefined || v.src !== undefined)
    && (v.color === undefined || color(v.color)) && (v.src === undefined || isImage(v.src)),
  palette: v => fields(v, ['version', 'colors']) && fields(v.colors, Object.keys(tokens))
    && Object.keys(v.colors).length > 0 && Object.values(v.colors).every(color),
  providers: v => fields(v, ['version', 'items']) && Array.isArray(v.items) && v.items.length <= 3
    && new Set(Array.from(v.items, item => item.id)).size === v.items.length
    && v.items.every(item => fields(item, ['id', 'label', 'icon'])
      && typeof item.id === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(item.id) && name(item.label, 32)
      && (item.icon === undefined || isImage(item.icon))),
  visual: v => v.type === 'none' ? fields(v, ['version', 'type'])
    : v.type === 'image' && fields(v, ['version', 'type', 'src', 'motion', 'still', 'position'])
      && isImage(v.src) && (v.still === undefined || isImage(v.still))
      && (v.motion === undefined || v.motion === 'drift' || v.motion === 'none')
      && (v.position === undefined || (Number.isInteger(v.position) && v.position >= 0 && v.position <= 100)),
}

// A conflict or a failing extension discards only its own contribution.
function readSlot<K extends keyof AccountSlotsV1>(key: K, emit: (collect: (slot: AccountSlotsV1[K]) => void) => void) {
  try {
    const entries: AccountSlotsV1[K][] = []
    emit(value => { entries.push(value) })
    if (entries.length !== 1) return
    const value = structuredClone(entries[0])
    if (value?.version === 1 && valid[key](value)) return value
  } catch { /* A decoration must never block sign-in. */ }
}

function readAppearance(ctx: Context): Appearance {
  return {
    brand: readSlot('brand', put => ctx.emit('user-auth/brand', put)),
    background: readSlot('background', put => ctx.emit('user-auth/background', put)),
    palette: readSlot('palette', put => ctx.emit('user-auth/palette', put)),
    providers: readSlot('providers', put => ctx.emit('user-auth/providers', put)),
    visual: readSlot('visual', put => ctx.emit('user-auth/visual', put)),
  }
}

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function variables({ background, palette, visual }: Appearance): string[] {
  const lines: string[] = []
  if (background?.color) lines.push('--dsw-alias-bg-layer-1: ' + background.color)
  if (background?.src) lines.push('--auth-art: url("' + background.src + '")')
  if (visual?.type === 'image' && visual.position !== undefined) lines.push('--auth-focus: ' + visual.position + '%')
  if (palette) for (const key of Object.keys(tokens) as (keyof typeof tokens)[]) {
    const value = palette.colors[key]
    if (value) lines.push(tokens[key] + ': ' + value)
  }
  return lines
}

export function accountAsset(ctx: Context, path: string, body: Buffer): string | Buffer {
  if (path !== '/auth/login' && path !== '/auth/account' && path !== '/auth/appearance.css') return body
  const slots = readAppearance(ctx)
  const css = variables(slots)
  if (path === '/auth/appearance.css') {
    return css.length ? ':root {\n  ' + css.join(';\n  ') + ';\n}\n' + body.toString('utf8') : ''
  }
  const { brand, providers, visual } = slots
  const metadata: string[] = []
  let html = body.toString('utf8')
  if (brand) {
    const title = escape(brand.name.trim())
    html = html.replace('<title>DSH 账号</title>', () => '<title>' + title + ' 账号</title>')
      .replace('aria-label="DSH account"', () => 'aria-label="' + title + ' account"')
    metadata.push('<meta name="application-name" content="' + title + '">',
      '<meta name="apple-mobile-web-app-title" content="' + title + '">',
      '<link rel="icon" href="' + brand.icon + '">')
    if (brand.touchIcon) metadata.push('<link rel="apple-touch-icon" href="' + brand.touchIcon + '">')
  }
  if (providers) metadata.push('<meta name="auth-providers" content="' + escape(JSON.stringify(providers.items)) + '">')
  if (visual) metadata.push('<meta name="auth-visual" content="' + escape(JSON.stringify(visual)) + '">')
  if (css.length) metadata.push('<link rel="stylesheet" href="/auth/appearance.css">')
  return metadata.length ? html.replace('</head>', () => metadata.join('\n    ') + '\n  </head>') : body
}
