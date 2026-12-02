/**
 * A tooltip that follows the Host's own bubble. The bubble is one node inside
 * the plugin's inert layer: a React child would sit inside the composer card or
 * the settings dialog, whose transforms make `position: fixed` resolve against
 * the wrong box.
 * @module prompt-enhancer/client/Tooltip
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { ensureLayer } from './layer'

const TIP_ID = 'dsh-prompt-enhancer-tip'

/** Gap between the anchor and the bubble. */
const GAP = 6

/** How long the pointer must rest before the bubble appears. */
const DELAY_MS = 400

/** Distance used to keep the bubble inside the viewport. */
const EDGE = 12

let showTimer: number | undefined

interface TooltipProps {
  readonly label: string
  readonly children: ReactNode
  /** Suppress the bubble without unmounting the anchor. */
  readonly disabled?: boolean
}

/** Create the shared bubble once and return it. */
function bubble(): HTMLElement {
  const existing = document.getElementById(TIP_ID)
  if (existing !== null) return existing
  const element = document.createElement('div')
  element.id = TIP_ID
  element.className = 'dpe-tip'
  element.setAttribute('role', 'tooltip')
  element.dataset.visible = 'false'
  ensureLayer().appendChild(element)
  return element
}

/** Place the bubble above one anchor. */
function place(element: HTMLElement, anchor: Element): void {
  const rect = anchor.getBoundingClientRect()
  const left = Math.min(Math.max(rect.left + rect.width / 2, EDGE), window.innerWidth - EDGE)
  element.style.left = `${left}px`
  element.style.top = `${rect.top - GAP}px`
}

/** Remove the bubble immediately, cancelling any pending show. */
export function hideTooltip(): void {
  if (showTimer !== undefined) {
    window.clearTimeout(showTimer)
    showTimer = undefined
  }
  const element = document.getElementById(TIP_ID)
  if (element !== null) element.dataset.visible = 'false'
}

/**
 * Show one label above an anchor after the hover delay.
 * @param anchor - the element the bubble points at.
 * @param label - already localized text.
 * @param delayMs - hover delay before the bubble appears.
 */
function schedule(anchor: Element | null, label: string, delayMs: number): void {
  if (anchor === null || label === '') return
  hideTooltip()
  showTimer = window.setTimeout(() => {
    showTimer = undefined
    if (!anchor.isConnected) return
    const element = bubble()
    element.textContent = label
    place(element, anchor)
    element.dataset.visible = 'true'
  }, delayMs)
}

/**
 * Wrap one control with a DSH-styled hover bubble.
 * @param props - the label, the anchor content, and whether the bubble is disabled.
 * @returns the anchor with its hover binding.
 */
export function Tooltip({ label, children, disabled = false }: TooltipProps) {
  const anchor = useRef<HTMLSpanElement | null>(null)

  // A scroll or resize invalidates the cached placement; hiding only when the
  // bubble is actually up keeps these handlers off the scroll hot path.
  useEffect(() => {
    const drop = (): void => {
      const element = document.getElementById(TIP_ID)
      if (element === null || element.dataset.visible !== 'true') return
      hideTooltip()
    }
    window.addEventListener('scroll', drop, { capture: true, passive: true })
    window.addEventListener('resize', drop, { passive: true })
    return () => {
      window.removeEventListener('scroll', drop, { capture: true })
      window.removeEventListener('resize', drop)
      hideTooltip()
    }
  }, [])

  return (
    <span
      ref={anchor}
      className="dpe-tip-anchor"
      onPointerEnter={() => {
        if (disabled) return
        schedule(anchor.current, label, DELAY_MS)
      }}
      onPointerLeave={hideTooltip}
      onPointerDown={hideTooltip}
      onFocusCapture={() => {
        if (disabled) return
        schedule(anchor.current, label, DELAY_MS)
      }}
      onBlurCapture={hideTooltip}
    >
      {children}
    </span>
  )
}
