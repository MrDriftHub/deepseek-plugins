import { createElement, Fragment, useEffect, useLayoutEffect, useRef } from 'react'
import css from './toast.css?inline'

export function Toast({ text, tone = 'info', actions, holdMs = 4000, onDone }) {
  const toast = useRef(null)
  const completion = useRef(onDone)
  const usePopover = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function'
  const nonce = typeof document === 'undefined' ? undefined : document.querySelector('meta[name="dsh-style-nonce"]')?.content

  useLayoutEffect(() => { completion.current = onDone }, [onDone])
  useLayoutEffect(() => {
    const element = toast.current
    if (!usePopover || element === null) return
    // A dialog opened by a parent layout effect must enter the top layer first.
    if (element.closest('dialog:not([open])')) {
      const frame = window.requestAnimationFrame(() => element.showPopover())
      return () => window.cancelAnimationFrame(frame)
    }
    element.showPopover()
  }, [usePopover])
  useEffect(() => {
    if (completion.current === undefined) return
    const timeout = window.setTimeout(() => completion.current?.(), holdMs)
    return () => window.clearTimeout(timeout)
  }, [holdMs])

  return createElement(Fragment, null,
    createElement('style', { nonce }, css),
    createElement('div', {
      ref: toast,
      className: 'dsh-plugin-toast',
      'data-tone': tone,
      'aria-atomic': true,
      role: tone === 'error' || tone === 'warning' ? 'alert' : 'status',
      ...(usePopover ? { popover: 'manual' } : {}),
    }, createElement('span', { className: 'dsh-plugin-toast-text' }, text,
      actions?.map(({ label, prefix, onClick }) => createElement(Fragment, { key: label }, prefix,
        createElement('button', { type: 'button', className: 'dsh-plugin-toast-action', onClick }, label))))),
  )
}
