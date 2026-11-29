/**
 * One inert, viewport-sized container for every transient surface this plugin
 * draws (tooltip bubble, failure notice).
 *
 * The layer is appended to `<body>` once, carries its geometry inline so it is
 * out of flow even before the stylesheet lands, and uses `contain: strict` so
 * nothing inside it can take part in the document's layout. Children therefore
 * cannot move the page, however they appear or disappear.
 * @module prompt-enhancer/client/layer
 */

const LAYER_ID = 'dsh-prompt-enhancer-layer'

/**
 * Return the shared layer, creating it on first use.
 * @returns the layer element.
 */
export function ensureLayer(): HTMLElement {
  const existing = document.getElementById(LAYER_ID)
  if (existing !== null) return existing
  const layer = document.createElement('div')
  layer.id = LAYER_ID
  // Inline: stylesheet-independent, and strict containment keeps descendants
  // out of this document's layout and paint.
  layer.style.position = 'fixed'
  layer.style.inset = '0'
  layer.style.zIndex = '1200'
  layer.style.pointerEvents = 'none'
  layer.style.contain = 'strict'
  document.body.appendChild(layer)
  return layer
}

/** Drop the layer and every surface inside it. */
export function removeLayer(): void {
  document.getElementById(LAYER_ID)?.remove()
}
