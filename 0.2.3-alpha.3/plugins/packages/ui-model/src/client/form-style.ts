/** Small login-token bridge; existing application theme values take precedence. */
import classes from './ModelsSection.module.css'
export const modelFormCss = `
.dsh-model-settings { min-width:0; font:inherit; --dsw-radius-sm:6px; --dsw-radius-md:7px; --dsw-radius-lg:10px; --dsw-radius-xl:12px; }
.dsh-model-settings > fieldset { min-width:0; margin:0; padding:0; border:0; }
.dsh-model-settings button { min-height:28px; white-space:nowrap; flex-shrink:0; }
.dsh-model-settings input { min-width:0; }
.dsh-model-settings input[type=checkbox], .dsh-model-settings input[type=radio] { width:14px; min-width:14px; height:14px; padding:0; box-shadow:none; }
.dsh-model-settings p { overflow-wrap:anywhere; }
.dsh-model-settings[data-presentation="setup"] .${classes['editor']} { padding:0; max-width:none; background:transparent; gap:12px; }
.dsh-model-settings[data-presentation="setup"] :is(.${classes['field']}, .${classes['setupCatalog']}) { gap:5px; }
.dsh-model-settings[data-presentation="setup"] .${classes['fieldLabel']} { color:var(--dsw-alias-label-primary); font-size:var(--dsh-start-field-font-size, 13px); line-height:18px; }
.dsh-model-settings[data-presentation="setup"] .${classes['input']} {
  height:var(--dsh-start-field-height, 40px);
  padding-inline-start:var(--dsh-start-field-padding, 12px);
  border:1px solid var(--dsw-alias-border-l4);
  border-radius:var(--dsh-start-field-radius, 7px);
  background:var(--dsw-alias-bg-layer-2);
  box-shadow:0 1px 2px #151b1505;
  font-size:var(--dsh-start-field-font-size, 13px);
}
.dsh-model-settings[data-presentation="setup"] input.${classes['input']}::placeholder { color:var(--dsw-alias-label-secondary); opacity:.72; }
.dsh-model-settings[data-presentation="setup"] .${classes['input']}:focus { border-color:var(--dsw-alias-state-business-primary); }
.dsh-model-settings[data-presentation="setup"] input.${classes['setupModelId']} { padding-inline-end:48px; }
.dsh-model-settings[data-presentation="setup"] .${classes['setupPickerRow']} input[aria-invalid="true"] { border-color:var(--dsw-alias-state-error-label); }
.dsh-model-settings[data-presentation="setup"] .${classes['capacityInput']} input.${classes['input']} { padding-inline-end:54px; }
.dsh-auth .dsh-model-settings button.${classes['setupPickerToggle']},
.dsh-model-settings button.${classes['setupPickerToggle']} { position:absolute; inset-block:1px; right:1px; width:40px; padding:0; min-height:0; display:grid; place-items:center; border:0; border-left:1px solid var(--dsw-alias-border-l3); border-radius:0 7px 7px 0; box-shadow:none; background:transparent; color:var(--dsw-alias-label-primary); }
.dsh-model-settings button.${classes['setupPickerToggle']}[aria-expanded="true"] svg { transform:rotate(180deg); }
.dsh-auth .dsh-model-settings button.${classes['setupPickerToggle']}:hover,
.dsh-model-settings button.${classes['setupPickerToggle']}:hover,
.dsh-model-settings .${classes['setupPickerMenu']} button:hover { background:var(--dsw-alias-interactive-bg-hover); }
.dsh-auth .dsh-model-settings .${classes['setupPickerMenu']} button,
.dsh-model-settings .${classes['setupPickerMenu']} button { display:block; width:100%; min-height:34px; padding:7px 10px; border:0; border-radius:var(--dsw-radius-sm); box-shadow:none; text-align:left; text-overflow:ellipsis; overflow:hidden; background:transparent; color:var(--dsw-alias-label-primary); }
.dsh-auth .dsh-model-settings button.${classes['setupAddModel']},
.dsh-model-settings button.${classes['setupAddModel']} { display:inline-flex; align-items:center; gap:4px; min-height:28px; padding:4px 6px; border:0; box-shadow:none; background:transparent; color:var(--dsw-alias-label-tertiary); font-size:12px; }
.dsh-auth .dsh-model-settings button.${classes['primaryButton']} { background:var(--dsw-alias-button-primary-fill); color:var(--dsw-alias-label-primary-foreground); border-color:transparent; }
.dsh-auth .dsh-model-settings button.${classes['iconButton']} { width:28px; min-height:28px; height:28px; padding:0; border:0; background:transparent; color:var(--dsw-alias-label-tertiary); }
.dsh-auth .dsh-model-settings button.${classes['iconButton']} svg { flex:none; }
.dsh-auth .dsh-model-settings button.${classes['iconButton']}:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
.dsh-auth .dsh-model-settings button.${classes['iconButtonDanger']}:hover:not(:disabled) { color:var(--dsw-alias-state-error-primary); }
.dsh-auth .dsh-model-settings button.${classes['helpButton']} { min-height:16px; width:16px; height:16px; padding:0; border-radius:50%; }
.dsh-auth .dsh-model-settings button.${classes['keyToggle']} { min-height:28px; width:28px; height:28px; padding:0; border:0; background:transparent; box-shadow:none; }
.dsh-auth .dsh-model-settings input.${classes['keyInputFilled']} { padding-right:40px; }
`
const fallbackTokens: Record<string, string> = {
  '--dsw-alias-label-tertiary': '#747b7a', '--dsw-alias-label-quaternary': '#9ca29f', '--dsw-alias-label-primary-foreground': '#fff',
  '--dsw-alias-settings-card-stroke': '#e1e5e2', '--dsw-alias-settings-card-fill': '#fff', '--dsw-alias-settings-card-module': '#f5f6f5',
  '--dsw-alias-bg-module-platform': 'var(--dsw-alias-settings-card-module)',
  '--dsw-alias-border-l1': '#bfc7c2', '--dsw-alias-border-l2': '#d3d9d5', '--dsw-alias-border-l3': '#e1e5e2',
  '--dsw-alias-button-primary-fill': '#009b72', '--dsw-alias-button-primary-hover': '#008965', '--dsw-alias-button-primary-active': '#007c5e',
  '--dsw-alias-state-success-primary': '#008b67', '--dsw-alias-state-warn-label': '#956324', '--dsw-alias-state-error-label': '#b32738',
  '--dsw-alias-interactive-bg-hover': '#f1f4f2', '--dsw-alias-interactive-bg-active': '#e7eee9', '--dsw-alias-bg-popup': '#fff',
  '--dsw-radius-sm': '6px', '--dsw-radius-md': '7px', '--dsw-radius-lg': '10px', '--dsw-radius-xl': '12px',
}
/** @param document - The configuration document. @returns Cleanup restoring only fallback tokens this mount supplied. */
export function installModelFormStyle(document: Document): () => void {
  const style = document.createElement('style'), nonce = document.querySelector<HTMLMetaElement>('meta[name="dsh-style-nonce"]')?.content
  if (nonce) style.nonce = nonce
  style.textContent = modelFormCss; document.head.append(style)
  const root = document.documentElement, previous = new Map<string, string>(), computed = document.defaultView?.getComputedStyle(root)
  for (const [name, value] of Object.entries(fallbackTokens)) if (!computed?.getPropertyValue(name).trim()) { previous.set(name, root.style.getPropertyValue(name)); root.style.setProperty(name, value) }
  return () => { style.remove(); for (const [name, value] of previous) { if (root.style.getPropertyValue(name) !== fallbackTokens[name]) continue; if (value) root.style.setProperty(name, value); else root.style.removeProperty(name) } }
}
