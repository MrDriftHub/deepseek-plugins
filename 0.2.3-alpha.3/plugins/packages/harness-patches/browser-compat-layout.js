/** Classic head script body. Preserve menu placement where CSS anchors are unavailable. */
export function installLegacyAnchorLayout(window, document) {
  const css = window.CSS
  if (typeof css?.supports !== 'function' || typeof css.escape !== 'function'
    || typeof window.ResizeObserver !== 'function' || typeof window.CSSStyleDeclaration !== 'function') return
  // A partial native implementation still owns its recognized CSSOM fields.
  if (css.supports('anchor-name', '--dsh-anchor') || css.supports('position-anchor', '--dsh-anchor')
    || css.supports('top', 'anchor(bottom)')) return

  const stylesheetId = 'dsh-legacy-menu-layout'
  if (document.getElementById(stylesheetId)) return

  const anchorName = '--dsh-legacy-anchor-name'
  const positionAnchor = '--dsh-legacy-position-anchor'
  const placedAttribute = 'data-dsh-legacy-menu-placed'
  const menuSelector = '[data-menu-material][data-anchor-side], [data-menu-material][data-model-menu], [data-menu-material][data-submenu-layout]'
  const anchorSelector = `[style*="${anchorName}:"]`
  const stylesheet = document.createElement('style')
  stylesheet.id = stylesheetId
  stylesheet.textContent = `
    [${placedAttribute}] {
      top: var(--dsh-legacy-menu-top) !important;
      left: var(--dsh-legacy-menu-left) !important;
      right: auto !important;
      bottom: auto !important;
      max-height: var(--dsh-legacy-menu-height) !important;
    }
    [${placedAttribute}][data-match-anchor-width],
    [${placedAttribute}][data-submenu-layout="page"] {
      min-width: var(--dsh-legacy-menu-width) !important;
    }
    [${placedAttribute}][data-submenu-layout="page"] {
      max-width: calc(100vw - 24px);
    }
  `
  document.head.append(stylesheet)

  // Old CSSOM discards unknown properties. Keep the official Menu's anchor ids
  // when React assigns them, including external anchors that use setProperty.
  const styleDeclaration = window.CSSStyleDeclaration.prototype
  const { setProperty, getPropertyValue, getPropertyPriority, removeProperty } = styleDeclaration
  const substitute = name => name === 'anchor-name' ? anchorName : name === 'position-anchor' ? positionAnchor : name
  styleDeclaration.setProperty = function (name, value, priority) {
    const property = substitute(name)
    if (property !== name && (value === '' || /^--dsh-(?:menu-trigger|submenu-parent)-[\w-]+$/.test(value))) {
      return setProperty.call(this, property, value, priority)
    }
    return setProperty.call(this, name, value, priority)
  }
  styleDeclaration.getPropertyValue = function (name) { return getPropertyValue.call(this, substitute(name)) }
  styleDeclaration.getPropertyPriority = function (name) { return getPropertyPriority.call(this, substitute(name)) }
  styleDeclaration.removeProperty = function (name) { return removeProperty.call(this, substitute(name)) }
  for (const [key, name] of [['anchorName', 'anchor-name'], ['positionAnchor', 'position-anchor']]) {
    if (key in styleDeclaration) continue
    Object.defineProperty(styleDeclaration, key, {
      configurable: true,
      get() { return this.getPropertyValue(name) },
      set(value) { this.setProperty(name, value) },
    })
  }

  const margin = 12
  const gap = 4
  const clamp = (value, low, high) => Math.max(low, Math.min(value, high))
  const pixels = value => `${Math.round(value)}px`
  const placeValue = (menu, property, value) => {
    const text = pixels(value)
    if (menu.style.getPropertyValue(property) !== text) menu.style.setProperty(property, text)
  }
  function belowOrAbove(anchor, height, top, bottom, preferAbove, spacing) {
    const above = anchor.top - height - spacing
    const below = anchor.bottom + spacing
    return preferAbove
      ? (above >= top || below + height > bottom ? above : below)
      : (below + height <= bottom || above < top ? below : above)
  }

  function place(menu, anchor, viewport, windowTop) {
    const model = menu.hasAttribute('data-model-menu')
    const submenu = menu.getAttribute('data-submenu-layout')
    const side = menu.getAttribute('data-anchor-side')
    const compactTop = menu.matches('[data-context-menu], [data-contextual]') ? margin : windowTop
    const bounds = anchor.getBoundingClientRect()
    const right = viewport.width - margin
    const bottom = viewport.height - margin
    const pageTop = clamp(bounds.top, compactTop, bottom)
    const available = bottom - (submenu === 'page' ? pageTop : compactTop)
    const heightLimit = model ? Math.min(available, 360, viewport.height - 96) : available
    placeValue(menu, '--dsh-legacy-menu-height', Math.max(1, heightLimit))
    placeValue(menu, '--dsh-legacy-menu-width', Math.max(0, Math.min(bounds.width, right - margin)))
    if (!menu.hasAttribute(placedAttribute)) menu.setAttribute(placedAttribute, '')

    const { width, height } = menu.getBoundingClientRect()
    let x = model || menu.getAttribute('data-anchor-align') === 'end' ? bounds.right - width : bounds.left
    let y = belowOrAbove(bounds, height, compactTop, bottom, model || side === 'top', model ? 8 : gap)
    if (side === 'right' || submenu === 'side') {
      x = bounds.right + gap + width <= right ? bounds.right + gap : bounds.left - width - gap
      y = bounds.top + (parseFloat(menu.style.getPropertyValue('--dsh-submenu-row-offset')) || 0)
    } else if (submenu === 'page') {
      x = bounds.left
      y = pageTop
    }
    placeValue(menu, '--dsh-legacy-menu-left', clamp(x, margin, right - width))
    placeValue(menu, '--dsh-legacy-menu-top', clamp(y, compactTop, bottom - height))
  }

  let frame = 0
  const watched = new Set()
  const resize = new window.ResizeObserver(schedule)
  function schedule() {
    if (!frame) frame = window.requestAnimationFrame(layout)
  }
  function layout() {
    frame = 0
    const menus = [...document.querySelectorAll(menuSelector)]
    const anchors = new Map()
    if (menus.length) {
      for (const element of document.querySelectorAll(anchorSelector)) {
        anchors.set(element.style.getPropertyValue(anchorName).trim(), element)
      }
    }
    const next = new Set()
    const viewport = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }
    const overlayTop = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--dsh-frame-overlay-top')) || 0
    for (const menu of menus) {
      const anchor = menu.hasAttribute('data-model-menu')
        ? document.querySelector(`button[aria-controls="${css.escape(menu.id)}"]`)
        : anchors.get(menu.style.getPropertyValue(positionAnchor).trim() || menu.style.getPropertyValue('--dsh-submenu-parent').trim())
      if (!anchor) continue
      place(menu, anchor, viewport, Math.max(margin, overlayTop))
      next.add(menu)
      next.add(anchor)
    }
    for (const element of watched) {
      if (next.has(element)) continue
      resize.unobserve(element)
      watched.delete(element)
    }
    for (const element of next) {
      if (watched.has(element)) continue
      resize.observe(element)
      watched.add(element)
    }
  }

  function ownsLayout(node) {
    return node instanceof window.Element && (node.matches(menuSelector) || node.matches(anchorSelector))
  }
  const mutations = new window.MutationObserver(records => {
    if (watched.size || records.some(record => ownsLayout(record.target) || [...record.addedNodes].some(node =>
      ownsLayout(node) || (node instanceof window.Element && node.querySelector(menuSelector))))) schedule()
  })
  mutations.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['style', 'data-anchor-side', 'data-anchor-align', 'data-submenu-layout', 'data-model-menu', 'aria-controls'],
  })
  window.addEventListener('scroll', schedule, { capture: true, passive: true })
  window.addEventListener('resize', schedule)
  schedule()
}
