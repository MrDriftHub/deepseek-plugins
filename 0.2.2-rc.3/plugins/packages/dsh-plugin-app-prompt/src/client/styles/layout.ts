export const layoutStyle = `
.prompt-page {
  --line: var(--dsw-alias-border-l3, ButtonBorder);
  --rule: var(--dsw-alias-border-l2, var(--line));
  --soft: var(--dsw-alias-interactive-bg-hover, ButtonFace);
  --sub: var(--dsw-alias-label-secondary, GrayText);
  --accent: var(--dsw-alias-state-business-primary, #b53417);
  --ink: var(--dsw-alias-label-primary, CanvasText);
  --surface: var(--dsw-alias-bg-layer-1, Canvas);
  --gap: 24px; --row: 52px;
  box-sizing: border-box; width: 100%; max-width: 1184px; height: 100%; min-width: 0;
  margin: 0 auto; padding: 20px 32px 16px; display: flex; flex-direction: column;
  color: var(--ink); font-size: 14px; line-height: 1.5; font-variant-numeric: tabular-nums;
}
.prompt-page * { box-sizing: border-box; min-width: 0 }
.prompt-page [hidden], .prompt-page .prompt-settings-layout[hidden] { display: none }
:where(.prompt-page) button, :where(.prompt-page) input, :where(.prompt-page) textarea { font: inherit; color: inherit }
:where(.prompt-page) button { cursor: pointer; background: none; padding: 0; border: 0 }
.prompt-page button:disabled, .prompt-page input:disabled { opacity: .46; cursor: default }
.prompt-page button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px }
.prompt-page h1 { flex:none; font-size:18px; line-height:34px; font-weight:600; margin:0 0 6px }
.prompt-main-nav { display:flex; gap:20px; flex:none; border-bottom:1px solid var(--line); margin-bottom:18px }
.prompt-main-nav button { border-bottom:2px solid transparent; height:48px; padding:0 1px; color:var(--sub) }
.prompt-main-nav button:hover { color:var(--ink) }
.prompt-main-nav button[aria-selected=true] { color:var(--ink); font-weight:600; border-color:var(--accent) }
.prompt-settings-layout { flex:1 }
.prompt-content { display:flex; flex-direction:column; min-height:0; width:100%; max-width:760px }
.prompt-actions { display:flex; align-items:center; justify-content:flex-end; gap:8px; margin-top:18px; flex:none }
.prompt-actions button, .prompt-error button { padding:0 14px; height:34px; border-radius:8px; background:var(--surface); border:1px solid var(--line) }
.prompt-actions button:enabled:hover { opacity:.84 }
.prompt-actions .prompt-save { color:var(--dsw-alias-label-primary-foreground,Canvas); background:var(--ink); border-color:transparent; font-weight:600 }
.prompt-error { color:var(--dsw-alias-state-error-primary,#b72525) }
.prompt-error button { margin-inline-start:12px; color:var(--ink) }
.prompt-skeleton { width:min(760px,100%); display:grid; gap:16px; align-content:start }
.prompt-skeleton span { height:46px; background:var(--soft); border-radius:8px }
@media(max-height:795px) {
  .prompt-page { --gap:18px; --row:46px; padding-block:14px }
  .prompt-actions { margin-top:14px }
}
@media(max-width:1080px) { .prompt-page { padding-inline:18px } }
@media(max-width:940px), (max-height:720px) {
  .prompt-page { --gap:12px; --row:42px; padding-block:12px }
  .prompt-page h1 { margin-bottom:4px }
  .prompt-main-nav { margin-bottom:12px; gap:14px }
  .prompt-main-nav button { height:38px }
  .prompt-actions { margin-top:12px }
}
@media(max-height:680px) {
  .prompt-page { --gap:9px; --row:38px }
}

.prompt-page .prompt-settings-layout {
  display: flex; align-items: stretch; gap: 24px; min-width: 0; min-height: 0;
}
.prompt-page .prompt-settings-nav {
  display: flex; flex: 0 0 clamp(200px, 23%, 280px); flex-direction: column; align-items: stretch;
  gap: 2px; min-height: 0; padding: 0 16px 0 0; margin: 0; overflow: auto;
  border-inline-end: 1px solid var(--line); box-sizing: border-box;
}
.prompt-page .prompt-settings-nav button[role=tab] {
  display: flex; position: relative; flex: none; isolation: isolate; align-items: center;
  justify-content: flex-start; height: 32px; min-height: 32px; padding: 0 12px; margin: 0;
  background: transparent; border: 0; font: inherit; font-size: 14px; font-weight: 400;
  line-height: 22px; color: var(--ink); text-align: start; cursor: pointer; white-space: nowrap;
}
.prompt-page .prompt-settings-nav button::before {
  content: ''; position: absolute; inset: 0; border-inline: 3px solid transparent; border-radius: 12px;
  background-clip: padding-box; z-index: -1; pointer-events: none;
}
.prompt-page .prompt-settings-nav button[role=tab][aria-selected=true] { color: var(--accent); font-weight: 600 }
.prompt-page .prompt-settings-nav button[aria-selected=true]::before { background-color: var(--soft) }
@media (hover:hover) {
  .prompt-page .prompt-settings-nav button:enabled:hover::before { background-color: var(--soft) }
}
.prompt-page .prompt-settings-nav button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: 12px }
.prompt-page .prompt-settings-select { display: none }
@media (max-width: 1220px) {
  .prompt-page .prompt-settings-layout { gap: 12px }
  .prompt-page .prompt-settings-nav { flex-basis: 190px; padding-inline-end: 8px }
}
@media (max-width: 940px) {
  .prompt-page .prompt-settings-layout { flex-direction: column }
  .prompt-page .prompt-settings-nav { display: none }
  .prompt-page select.prompt-settings-select {
    display: block; flex: none; height: 34px; width: 100%; padding: 0 10px;
    font: inherit; color: var(--ink); border-radius: 8px; border: 1px solid var(--line);
    background: var(--dsw-alias-bg-layer-1, Canvas); box-sizing: border-box;
  }
}
`
