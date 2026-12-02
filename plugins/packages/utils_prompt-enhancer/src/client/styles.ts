/**
 * Stylesheet installation for the enhancer's composer seat and Settings form.
 * The sheet is a string so the dynamic browser bundle carries no relative asset
 * import, and removal is tied to the plugin fiber through `ctx.effect`.
 * @module prompt-enhancer/client/styles
 */

import { toastCss } from './toast-css'

const STYLE_ID = 'dsh-prompt-enhancer-styles'

const SHEET = `
.dpe-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-inline-end: -6px;
}

/* Share the editor's grid cell so wrapping adds actual height to the scrollport. */
:has(> .dpe-ghost) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

:has(> .dpe-ghost) > :is([data-composer-input], textarea, [contenteditable="true"]),
.dpe-ghost {
  grid-area: 1 / 1;
  min-width: 0;
}

.dpe-ghost {
  align-self: start;
  padding: 4px 8px 0 14px;
  font-family: var(--dsw-font-family, inherit);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary);
  opacity: 0.75;
  pointer-events: none;
  user-select: none;
}

:has(> .dpe-ghost) > [data-composer-placeholder] {
  visibility: hidden;
}

/* Inert overlay layer: the inline style on the element carries the same rules;
   this block keeps them true if a host rewrite strips style attributes. */
#dsh-prompt-enhancer-layer {
  position: fixed;
  inset: 0;
  z-index: 1200;
  pointer-events: none;
  contain: strict;
}

.dpe-tip-anchor {
  display: inline-flex;
  min-width: 0;
}

.dpe-button {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}

.dpe-button:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 82%, var(--dsw-alias-label-secondary));
  color: var(--dsw-alias-label-primary);
}

.dpe-button:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 2px;
}

.dpe-button:disabled {
  opacity: 0.45;
  pointer-events: none;
}

.dpe-spin {
  animation: dpe-spin 1s linear infinite;
}

@keyframes dpe-spin {
  to { transform: rotate(360deg); }
}

/* Host tooltip surface inside the inert layer: same tokens as the built-in
   Tooltip, positioned against the viewport, shown by attribute so it never
   inserts or removes a node in the page's layout. */
.dpe-tip {
  position: absolute;
  transform: translate(-50%, -100%);
  width: max-content;
  box-sizing: border-box;
  max-width: min(50vw, calc(100vw - 24px));
  padding: 3px 7px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-tooltip-bg, #2b2f36);
  color: var(--dsw-static-neutral-bluish-00, #fff);
  font-size: 13px;
  line-height: 20px;
  white-space: pre-line;
  overflow-wrap: break-word;
  pointer-events: none;
  opacity: 0;
  transition: opacity 120ms var(--ds-ease-in-out, ease);
}

.dpe-tip[data-visible='true'] {
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .dpe-tip { transition: none; }
}

/* Settings form inside the Plugins page. */
.dpe-cfg {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.dpe-cfg-empty {
  display: grid;
  min-height: 184px;
  place-items: center;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
}

.dpe-cfg-skeleton-label,
.dpe-cfg-skeleton-control {
  display: block;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-2));
}

.dpe-cfg-skeleton-label {
  align-self: start;
  width: min(104px, 75%);
  height: 12px;
  margin-block: 4px;
}

.dpe-cfg-skeleton-control {
  height: 34px;
}

.dpe-cfg-skeleton-action {
  height: 36px;
}

.dpe-cfg-skeleton[data-kind='textarea'] .dpe-cfg-skeleton-control {
  grid-column: 1 / -1;
  height: 88px;
}

.dpe-cfg-skeleton[data-kind='toggle'] .dpe-cfg-skeleton-control {
  width: 40px;
  height: 22px;
  border-radius: 999px;
}

.dpe-cfg-grid {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dpe-cfg-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 240px;
  gap: 16px;
  align-items: start;
}

.dpe-cfg-row[data-kind='textarea'],
.dpe-cfg-row[data-kind='toggle'] {
  grid-template-columns: minmax(0, 1fr) 240px;
}

.dpe-cfg-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dpe-cfg-label {
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
}

.dpe-cfg-hint {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}

.dpe-cfg-input {
  width: 100%;
  box-sizing: border-box;
  min-width: 0;
  padding: 6px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
}

.dpe-cfg-input:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}

.dpe-cfg-input:disabled {
  opacity: 0.6;
  cursor: default;
}

/* The built-in instruction sits in the field as a dimmed hint, never as a value. */
.dpe-cfg-input::placeholder {
  color: var(--dsw-alias-label-secondary);
  opacity: 0.55;
}

.dpe-cfg-textarea {
  min-height: 88px;
  resize: vertical;
  font-family: inherit;
}

.dpe-cfg-row[data-kind='textarea'] .dpe-cfg-input {
  grid-column: 1 / -1;
}

.dpe-cfg-switch {
  display: inline-flex;
  align-items: center;
  width: 40px;
  height: 22px;
  padding: 2px;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-2));
  cursor: pointer;
  transition: background 120ms ease;
}

.dpe-cfg-switch[aria-checked='true'] {
  background: var(--dsw-alias-brand-primary);
}

.dpe-cfg-switch:disabled {
  opacity: 0.5;
  cursor: default;
}

.dpe-cfg-knob {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--dsw-static-neutral-bluish-00, #fff);
  transition: transform 120ms ease;
}

.dpe-cfg-switch[aria-checked='true'] .dpe-cfg-knob {
  transform: translateX(18px);
}

/* Host picker surface: bordered pill, chevron, and a menu panel under it. */
.dpe-picker {
  position: relative;
  display: block;
  min-width: 0;
}

.dpe-picker-button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.dpe-picker-button:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2);
}

.dpe-picker-button:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}

.dpe-picker-button:disabled {
  opacity: 0.6;
  cursor: default;
}

.dpe-picker-value {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dpe-picker-caret {
  flex: none;
  color: var(--dsw-alias-label-secondary);
}

.dpe-picker-menu {
  position: absolute;
  z-index: 40;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 240px;
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: 0 8px 24px rgb(0 0 0 / 12%);
}

.dpe-picker-item {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: calc(var(--dsw-radius-md) - 2px);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  text-align: start;
  cursor: pointer;
}

.dpe-picker-item:hover {
  background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-2));
}

.dpe-picker-item[data-selected='true'] {
  color: var(--dsw-alias-brand-primary);
}

.dpe-picker-item-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dpe-cfg-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  min-width: 0;
}

.dpe-cfg-save,
.dpe-cfg-cancel {
  height: 36px;
  padding: 0 14px;
  border-radius: var(--dsw-radius-md);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.dpe-cfg-save {
  border: 1px solid transparent;
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-static-neutral-bluish-00, #fff);
}

.dpe-cfg-save:disabled,
.dpe-cfg-cancel:disabled,
.dpe-cfg-actions button[aria-disabled='true'] {
  opacity: 0.45;
  cursor: default;
}

.dpe-cfg-cancel {
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
}

`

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
  element.textContent = SHEET + toastCss
  document.head.appendChild(element)
  return () => element.remove()
}
