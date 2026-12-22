import { useRef, useLayoutEffect } from 'react'
import { toggle } from '../utils/table'

export function usePageSize(ready: boolean) {
  const page = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const root = page.current
    if (!root) return
    // The sidebar and split panes can resize the page without resizing the window.
    const measure = () => {
      const width = root.clientWidth
      root.classList.toggle('cu-compact', width <= 930)
      root.classList.toggle('cu-narrow', width <= 730)
      root.classList.toggle('cu-small', width <= 570)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize',measure)
      return () => window.removeEventListener('resize',measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  },[ready])
  return page
}
