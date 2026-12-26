import { composerStyle } from './composer'
import { layoutStyle } from './layout'
import { systemStyle } from './system'
import { optimizationStyle } from './optimization'
import { pickerStyle } from './picker'

const STYLE_ID = 'dsh-app-prompt-styles'
const SHEET = [composerStyle, layoutStyle, systemStyle, optimizationStyle, pickerStyle].join('\n')

/**
 * Install the sheet once per page and return its removal.
 * @returns disposer removing the sheet.
 */
export function installStyles(): () => void {
  const existing = document.getElementById(STYLE_ID)
  if (existing !== null) return () => existing.remove()
  const element = document.createElement('style')
  element.id = STYLE_ID
  const nonce = document.querySelector<HTMLMetaElement>('meta[name="dsh-style-nonce"]')?.content
  if (nonce) element.nonce = nonce
  element.textContent = SHEET
  document.head.appendChild(element)
  return () => element.remove()
}
