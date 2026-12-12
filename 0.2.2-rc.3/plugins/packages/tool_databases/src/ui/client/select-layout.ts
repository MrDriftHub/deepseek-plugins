const viewportMargin = 12
const gap = 6
const listHeightLimit = 288
const styleNames = ['top', 'left', 'min-width', 'max-width', 'max-height'] as const

function supportsAnchoredSelect(): boolean {
  const css = window.CSS
  return typeof css?.supports === 'function'
    && css.supports('anchor-name', '--dsh-db-select')
    && css.supports('position-anchor', '--dsh-db-select')
    && css.supports('top', 'anchor(bottom)')
    && css.supports('min-width', 'anchor-size(width)')
    && css.supports('position-try-fallbacks', '--dsh-db-select-above')
}

/** Position the open Select on browsers that cannot use the CSS anchors. */
export function installSelectLayoutFallback(trigger: HTMLButtonElement, panel: HTMLDivElement, list: HTMLDivElement): (() => void) | undefined {
  if (supportsAnchoredSelect()) return

  const root = panel.ownerDocument.documentElement
  const setPixels = (name: typeof styleNames[number], value: number): void => {
    const property = `--dsh-db-select-${name}`
    const pixels = `${Math.round(value)}px`
    if (panel.style.getPropertyValue(property) !== pixels) panel.style.setProperty(property, pixels)
  }

  function place(): void {
    const bounds = trigger.getBoundingClientRect()
    const rightEdge = root.clientWidth - viewportMargin
    const bottomEdge = root.clientHeight - viewportMargin
    const topInset = parseFloat(window.getComputedStyle(root).getPropertyValue('--dsh-frame-overlay-top')) || 0
    const topEdge = Math.max(viewportMargin, topInset)
    const widthLimit = Math.max(1, rightEdge - viewportMargin)
    setPixels('max-width', widthLimit)
    setPixels('min-width', Math.min(bounds.width, widthLimit))

    const above = bounds.top - gap
    const below = bounds.bottom + gap
    const roomAbove = above - topEdge
    const roomBelow = bottomEdge - below
    // Ignore the previous height cap when deciding whether the list can grow again.
    const desiredHeight = Math.min(listHeightLimit, list.scrollHeight + list.offsetHeight - list.clientHeight)
    const opensAbove = desiredHeight > roomBelow && roomAbove > roomBelow
    const room = opensAbove ? roomAbove : roomBelow
    setPixels('max-height', Math.max(1, Math.min(desiredHeight, room)))

    const { width, height } = panel.getBoundingClientRect()
    const left = bounds.left + width <= rightEdge ? bounds.left : bounds.right - width
    const top = opensAbove ? above - height : below
    setPixels('left', Math.max(viewportMargin, Math.min(left, rightEdge - width)))
    setPixels('top', Math.max(topEdge, Math.min(top, bottomEdge - height)))
  }

  let frame = 0
  function schedule(): void {
    if (frame) return
    frame = window.requestAnimationFrame(() => {
      frame = 0
      place()
    })
  }

  panel.setAttribute('data-legacy-layout', '')
  place()
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined
  resize?.observe(trigger)
  resize?.observe(list)
  const content = new MutationObserver(schedule)
  content.observe(list, { subtree: true, childList: true, characterData: true })
  window.addEventListener('resize', schedule)
  window.addEventListener('scroll', schedule, { capture: true, passive: true })

  return () => {
    if (frame) window.cancelAnimationFrame(frame)
    resize?.disconnect()
    content.disconnect()
    window.removeEventListener('resize', schedule)
    window.removeEventListener('scroll', schedule, true)
    panel.removeAttribute('data-legacy-layout')
    for (const name of styleNames) panel.style.removeProperty(`--dsh-db-select-${name}`)
  }
}
