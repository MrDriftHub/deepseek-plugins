export const systemStyle = `
.prompt-system-fields { display:flex; flex-direction:column; gap:var(--gap); min-height:0; overflow:auto; overscroll-behavior:contain }
.prompt-system-item { display:flex; flex-direction:column; min-height:104px; height:clamp(134px,19vh,186px) }
.prompt-field { display:flex; flex-direction:column; gap:6px; flex:1; min-height:0 }
.prompt-field-title, .prompt-hint { display:flex; align-items:center; justify-content:space-between; gap:8px }
.prompt-field-title label { font-weight:600 }
.prompt-field-title button { display:flex; align-items:center; justify-content:center; padding:0 4px; min-width:24px; height:25px; color:var(--sub) }
.prompt-field-title button:hover, .prompt-hint button:enabled:hover { color:var(--accent) }
.prompt-field textarea { width:100%; flex:auto; height:0; min-height:40px; border:1px solid var(--line); background:var(--surface); color:var(--ink); border-radius:8px; padding:9px 11px; resize:none; line-height:1.55; font-size:14px }
.prompt-field textarea:focus { border-color:var(--accent); outline:1px solid var(--accent); outline-offset:-1px }
.prompt-field textarea::placeholder { color:var(--dsw-alias-label-tertiary,var(--sub)); opacity:1 }
.prompt-hint { color:var(--sub); font-size:12px; line-height:18px }
.prompt-hint > :last-child { flex:none }
.prompt-hint kbd { font:inherit; border:1px solid var(--line); border-radius:4px; padding:0 4px }
.prompt-field dialog { width:min(1050px,94vw); height:90vh; background:var(--surface); color:var(--ink); border:1px solid var(--line); border-radius:16px; padding:20px }
.prompt-field dialog::backdrop { background:rgb(0 0 0 / .3) }
.prompt-field dialog[open] { display:flex; flex-direction:column; gap:12px }
@media(max-height:740px) {
 .prompt-system-fields { gap:10px }
 .prompt-field { gap:4px }
}
`
