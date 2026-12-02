/**
 * One page-level Toast for settings and composer feedback that must leave
 * the current controls and their drafts in place.
 *
 * The bubble is created once inside the inert layer and toggled by attribute:
 * no node insertion or removal, no layout participation, so a failing request
 * cannot move the page.
 * @module prompt-enhancer/client/notice
 */
import { ensureLayer } from './layer'

const NOTICE_ID = 'dsh-prompt-enhancer-notice'

/** How long one notice stays visible. */
const LIFETIME_MS = 4000

let timer: number | undefined

/** Create the notice once and return it. */
function bubble(): HTMLElement {
  const existing = document.getElementById(NOTICE_ID)
  if (existing !== null) return existing
  const element = document.createElement('div')
  element.id = NOTICE_ID
  element.className = 'dsh-plugin-toast'
  element.hidden = true
  if (typeof element.showPopover === 'function') element.setAttribute('popover', 'manual')
  ensureLayer().appendChild(element)
  return element
}

/**
 * Show one transient notice, replacing the previous one.
 * @param text - localized message.
 * @param tone - `error` colors the bubble, `info` keeps it neutral.
 */
export function showNotice(text: string, tone: 'info' | 'error'): void {
  if (text === '' || typeof document === 'undefined') return
  const element = bubble()
  element.dataset.tone = tone
  element.setAttribute('role', tone === 'error' ? 'alert' : 'status')
  element.setAttribute('aria-atomic', 'true')
  element.textContent = text
  if (element.hidden) {
    element.hidden = false
    element.showPopover?.()
  }
  if (timer !== undefined) window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    dismissNotice()
  }, LIFETIME_MS)
}

/** Hide the bubble immediately, for plugin teardown. */
export function dismissNotice(): void {
  if (timer !== undefined) {
    window.clearTimeout(timer)
    timer = undefined
  }
  const element = document.getElementById(NOTICE_ID)
  if (element === null || element.hidden) return
  element.hidePopover?.()
  element.hidden = true
}
