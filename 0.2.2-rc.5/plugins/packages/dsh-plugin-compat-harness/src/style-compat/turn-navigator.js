export function installLegacyTurnNavigator(window, document) {
  if (window.CSS?.supports('(width: 1cqw) and (container-type: inline-size)')) return
  if (typeof window.ResizeObserver !== 'function' || typeof window.MutationObserver !== 'function') return

  const navigatorSelector = '[data-conversation-scroll] nav[aria-label]'
  const navigatorAttribute = 'data-dsh-legacy-turn-navigator'
  const slotWidthProperty = '--dsh-legacy-turn-slot-width'
  const railsBySlot = new Map()

  // The official container query measures the slot's content box, excluding
  // its padding for the composer and document panel gutters.
  const resize = new window.ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const rail = railsBySlot.get(target)
      if (!rail) continue
      const width = `${contentRect.width}px`
      const visibility = contentRect.width <= 900 ? 'hidden' : 'visible'
      if (rail.getAttribute(navigatorAttribute) !== visibility) rail.setAttribute(navigatorAttribute, visibility)
      if (rail.style.getPropertyValue(slotWidthProperty) !== width) rail.style.setProperty(slotWidthProperty, width)
    }
  })

  function watchRail(rail) {
    const slot = rail.parentElement
    if (!slot || railsBySlot.has(slot)) return
    // The official rail declares this custom property before any turn mounts.
    // It identifies the component without translated labels or CSS module hashes.
    if (!window.getComputedStyle(rail).getPropertyValue('--turn-rail-band').trim()) return
    railsBySlot.set(slot, rail)
    resize.observe(slot)
  }

  function watchRails(node) {
    if (node.matches(navigatorSelector)) watchRail(node)
    node.querySelectorAll(navigatorSelector).forEach(watchRail)
  }

  const mutations = new window.MutationObserver(records => {
    if (railsBySlot.size && records.some(record => record.removedNodes.length)) {
      for (const [slot, rail] of railsBySlot) {
        if (rail.isConnected && rail.parentElement === slot) continue
        resize.unobserve(slot)
        railsBySlot.delete(slot)
        rail.removeAttribute(navigatorAttribute)
        rail.style.removeProperty(slotWidthProperty)
      }
    }
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (node instanceof window.Element && node.isConnected) watchRails(node)
      }
    }
  })
  mutations.observe(document.documentElement, { subtree: true, childList: true })
  watchRails(document.documentElement)
}
