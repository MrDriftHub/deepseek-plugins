import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function AnchoredPopup({ anchor, align = 'start', className, children, onHide }: {
  anchor: HTMLElement
  align?: 'start' | 'end'
  className: string
  children: ReactNode
  onHide: () => void
}) {
  const panel = anchor.closest<HTMLElement>('.uir-dialog, .uir-settings, .uir-document-page')
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const popup = ref.current
    if (!panel || !popup) return
    const scroll = anchor.closest('.uir-queue-scroll, .uir-fields, .uir-tablewrap')
    const header = scroll?.querySelector('thead th')
    const place = () => {
      const bounds = panel.getBoundingClientRect()
      const rect = anchor.getBoundingClientRect()
      const clip = scroll?.getBoundingClientRect() || bounds
      const visibleTop = header?.getBoundingClientRect().bottom ?? clip.top
      if (!anchor.isConnected || rect.bottom <= visibleTop || rect.top >= clip.bottom ||
          rect.right <= clip.left || rect.left >= clip.right) return onHide()
      const left = Math.max(0, bounds.left) + 5
      const right = Math.min(document.documentElement.clientWidth, bounds.right) - 5
      const top = Math.max(0, bounds.top) + 5
      const bottom = Math.min(document.documentElement.clientHeight, bounds.bottom) - 5
      popup.style.maxWidth = Math.max(0, right - left) + 'px'
      const below = bottom - rect.bottom - 4
      const above = rect.top - top - 4
      const flip = below < popup.scrollHeight && above > below
      popup.style.maxHeight = Math.max(0, flip ? above : below) + 'px'
      const x = align === 'end' ? rect.right - popup.offsetWidth : rect.left
      popup.style.left = Math.max(left, Math.min(x, right - popup.offsetWidth)) - bounds.left - panel.clientLeft + panel.scrollLeft + 'px'
      popup.style.top = (flip ? rect.top - 4 - popup.offsetHeight : rect.bottom + 4) - bounds.top - panel.clientTop + panel.scrollTop + 'px'
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(panel)
    resize.observe(anchor)
    const onScroll = (e: Event) => { if (!popup.contains(e.target as Node)) place() }
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', place)
    return () => {
      resize.disconnect()
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', place)
    }
  }, [align, anchor, panel, onHide])
  return panel && createPortal(<div ref={ref} className={'uir-popup ' + className}>{children}</div>, panel)
}
