/**
 * Document-wide input tracking shared by tooltips and focus-ring styles.
 * Tooltips follow the last input; rings follow navigation or a key followed by
 * focus on a different control. Modifiers and refocusing alone keep rings silent.
 * The owning plugin installs and releases the listeners; Node imports are inert.
 */

/** Modality values published on the document element. */
export const INPUT_MODALITY = { pointer: 'pointer', keyboard: 'keyboard' } as const

/** Attribute carrying whether focus navigation last owned focus. */
export const INPUT_MODALITY_ATTRIBUTE = 'data-input-modality'

const FOCUS_NAVIGATION = new Set(['Tab', 'Home', 'End', 'PageUp', 'PageDown'])

let pointer = false
let pointerOwnsFocus = false
let keyFocusOrigin: EventTarget | undefined

function publish(): void {
  document.documentElement.setAttribute(INPUT_MODALITY_ATTRIBUTE, pointerOwnsFocus ? INPUT_MODALITY.pointer : INPUT_MODALITY.keyboard)
}

/**
 * Whether the last input came from a pointer, independently of ring visibility.
 * @returns True after pointer input; false after any key.
 */
export function pointerModality(): boolean {
  return pointer
}

/** Install this plugin's modality listeners until its owning effect is released. */
export function installInputModality(): () => void {
  if (typeof window === 'undefined') return () => {}
  const pointerDown = (): void => {
    pointer = true
    pointerOwnsFocus = true
    keyFocusOrigin = undefined
    publish()
  }
  const keyDown = (event: KeyboardEvent): void => {
    pointer = false
    if (event.isComposing) {
      keyFocusOrigin = undefined
      return
    }
    // composedPath preserves the real control inside an open shadow root.
    keyFocusOrigin = event.composedPath()[0]
    if (!FOCUS_NAVIGATION.has(event.key) && !event.key.startsWith('Arrow')) return
    pointerOwnsFocus = false
    publish()
  }
  const focusIn = (event: FocusEvent): void => {
    if (keyFocusOrigin === undefined || event.composedPath()[0] === keyFocusOrigin) return
    keyFocusOrigin = undefined
    if (!pointerOwnsFocus) return
    pointerOwnsFocus = false
    publish()
  }
  const blur = (): void => { keyFocusOrigin = undefined }
  window.addEventListener('pointerdown', pointerDown, true)
  window.addEventListener('keydown', keyDown, true)
  window.addEventListener('focusin', focusIn, true)
  window.addEventListener('blur', blur)
  return () => {
    window.removeEventListener('pointerdown', pointerDown, true)
    window.removeEventListener('keydown', keyDown, true)
    window.removeEventListener('focusin', focusIn, true)
    window.removeEventListener('blur', blur)
    keyFocusOrigin = undefined
  }
}
