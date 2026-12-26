export const pickerStyle = `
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
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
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
  border-radius: 8px;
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
  background: var(--dsw-alias-bg-layer-1);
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

`
