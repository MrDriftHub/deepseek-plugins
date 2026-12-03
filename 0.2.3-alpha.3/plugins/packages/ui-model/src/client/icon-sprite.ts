/** Standalone configuration documents use the official icon artwork; an existing application theme sprite is reused. */
import { ICON_SYMBOLS } from '@deepseek-ai/dsh-client-ui-primitives'
const namespace = 'http://www.w3.org/2000/svg'
const dropped = new Set(['width', 'height', 'xmlns', 'class', 'aria-hidden'])
/** @param document - The configuration document. @returns Release of this mount's shared, fallback-only official sprite. */
export function installModelIconSprite(document: Document): () => void {
  if (document.querySelector('[data-dsh-icon-sprite]')) return () => {}
  let sprite = document.querySelector<SVGSVGElement>('[data-dsh-model-icon-sprite]')
  if (!sprite) {
    sprite = document.createElementNS(namespace, 'svg'); sprite.setAttribute('aria-hidden', 'true'); sprite.dataset.dshModelIconSprite = '0'
    sprite.style.position = 'absolute'; sprite.style.width = '0'; sprite.style.height = '0'; sprite.style.overflow = 'hidden'
    for (const [id, markup] of Object.entries(ICON_SYMBOLS)) {
      if (document.getElementById(id)) continue
      const source = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement, symbol = document.createElementNS(namespace, 'symbol')
      for (const { name, value } of source.attributes) if (!dropped.has(name)) symbol.setAttribute(name, value)
      symbol.id = id; symbol.append(...[...source.childNodes].map(node => document.importNode(node, true))); sprite.append(symbol)
    }
    document.body.prepend(sprite)
  }
  const owned = sprite
  owned.dataset.dshModelIconSprite = String(Number(owned.dataset.dshModelIconSprite) + 1)
  return () => { const count = Number(owned.dataset.dshModelIconSprite) - 1; if (count <= 0) owned.remove(); else owned.dataset.dshModelIconSprite = String(count) }
}
