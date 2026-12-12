const viewportInset = 12
const sideGap = 8
const verticalGap = 6

/** Position the installation submenu when the browser cannot follow its CSS anchor. */
export function installPluginSubmenuLayout(anchor: HTMLElement, menu: HTMLElement): (() => void) | undefined {
  const { defaultView: view, documentElement: viewport } = anchor.ownerDocument
  if (!view || view.CSS?.supports('(anchor-name: --dsh-plugin-actions) and (left: anchor(right)) and (position-try-fallbacks: --dsh-platform-menu-left)')) return

  menu.dataset.legacyLayout = ''
  function place(): void {
    const right = viewport.clientWidth - viewportInset
    const bottom = viewport.clientHeight - viewportInset
    menu.style.maxHeight = `${Math.max(1, bottom - viewportInset)}px`

    const row = anchor.getBoundingClientRect()
    const { width, height } = menu.getBoundingClientRect()
    let left = row.right + sideGap
    let top = row.top
    if (left + width > right) {
      left = row.left - sideGap - width
      if (left < viewportInset) {
        left = row.right - width
        top = row.bottom + verticalGap
        if (top + height > bottom && row.top - verticalGap - height >= viewportInset) {
          top = row.top - verticalGap - height
        }
      }
    }
    menu.style.left = `${Math.max(viewportInset, Math.min(left, right - width))}px`
    menu.style.top = `${Math.max(viewportInset, Math.min(top, bottom - height))}px`
  }

  let frame = 0
  function schedule(): void {
    if (frame || !view) return
    frame = view.requestAnimationFrame(() => {
      frame = 0
      place()
    })
  }
  place()
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined
  observer?.observe(anchor)
  observer?.observe(menu)
  view.addEventListener('resize', schedule)
  view.addEventListener('scroll', schedule, { capture: true, passive: true })

  return () => {
    if (frame) view.cancelAnimationFrame(frame)
    observer?.disconnect()
    view.removeEventListener('resize', schedule)
    view.removeEventListener('scroll', schedule, true)
  }
}
