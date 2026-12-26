export const optimizationStyle = `
.prompt-options { display:flex; flex-direction:column; gap:var(--gap); margin:0; border:0; padding:0; min-width:0; min-height:0; overflow:auto; overscroll-behavior:contain }
.prompt-options > section { flex:none }
.prompt-options h2 { font-size:15px; font-weight:600; line-height:23px; margin:0; padding:4px 0 10px; border-bottom:1px solid var(--line) }
.prompt-row { display:flex; gap:8px; justify-content:space-between; align-items:center; min-height:var(--row) }
.prompt-row + .prompt-row { border-top:1px solid var(--rule) }
.prompt-row small { margin-left:auto; font-size:12px }
.prompt-number { display:flex; align-items:center; width:min(150px,46%); height:34px; padding:0 11px; gap:6px; border:1px solid var(--line); border-radius:8px; background:var(--surface) }
.prompt-number:focus-within { outline:1px solid var(--accent); outline-offset:-1px }
.prompt-number input { width:100%; border:0; outline:none; padding:0; background:none; font-size:13px; appearance:textfield; -moz-appearance:textfield }
.prompt-number input::-webkit-inner-spin-button, .prompt-number input::-webkit-outer-spin-button { -webkit-appearance:none; margin:0 }
.prompt-number span { font-size:12px; color:var(--sub); flex:none }
.prompt-switch { display:flex; align-items:center; width:35px; height:34px; position:relative; flex:none }
.prompt-switch::before { content:''; width:35px; height:20px; border-radius:12px; background:var(--dsw-alias-label-tertiary,var(--sub)) }
.prompt-switch::after { content:''; position:absolute; left:3px; top:10px; width:14px; height:14px; border-radius:50%; background:white }
.prompt-switch[aria-checked=true]::before { background:var(--accent) }
.prompt-switch[aria-checked=true]::after { transform:translateX(15px) }
.prompt-row .dpe-picker { width:min(224px,62%) }
.prompt-long .prompt-options { flex:1; max-height:790px }
.prompt-long .prompt-field { min-height:140px }
.prompt-long textarea { padding:12px 14px; font-size:13px; line-height:1.55 }
@media(max-height:795px) { .prompt-options h2 { padding:3px 0 7px } }
@media(max-height:720px) { .prompt-options h2 { padding:0 0 5px } }
@media(max-width:560px) { .prompt-row { flex-wrap:wrap; column-gap:4px } .prompt-row small { order:1; width:100% } }
`
