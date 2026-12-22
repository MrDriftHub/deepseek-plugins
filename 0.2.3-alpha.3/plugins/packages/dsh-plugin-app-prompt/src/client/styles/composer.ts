export const composerStyle = `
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
#dsh-app-prompt-layer {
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

`
