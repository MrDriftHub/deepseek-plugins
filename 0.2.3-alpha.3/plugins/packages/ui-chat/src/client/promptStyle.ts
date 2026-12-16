export const style = `
.ui-chat-settings {
  --chat-border:var(--dsw-alias-border-l3,#d7ccc5);
  --chat-muted:var(--dsw-alias-label-secondary,#62544b);
  --chat-accent:var(--dsw-alias-state-business-primary,#b53619);
  --chat-error:var(--dsw-alias-state-error-primary,#bd3424);
  --chat-editor-height:clamp(78px,13vh,114px);
  display:flex; flex-direction:column; align-self:stretch; height:100%; min-width:0; min-height:0;
  font-size:14px; line-height:1.5; color:var(--dsw-alias-label-primary,CanvasText);
}
.ui-chat-settings * { box-sizing:border-box }
.ui-chat-settings h2 { margin:0 0 10px; font-size:18px; line-height:28px; font-weight:600 }
.ui-chat-settings h3 { margin:0 0 16px; font:inherit; border-bottom:1px solid var(--chat-border) }
.ui-chat-settings h3 span { display:inline-block; font-weight:600; padding:7px 9px; border-bottom:2px solid var(--chat-accent) }
.ui-chat-settings form { display:flex; flex-direction:column; flex:1; min-height:0; margin:0 }
.ui-chat-settings .chat-fields { min-height:0; overflow-y:auto }
.ui-chat-settings .chat-field { display:flex; flex-direction:column; gap:5px }
.ui-chat-settings .chat-field+.chat-field { margin-top:18px }
.ui-chat-settings label { font-weight:550 }
.ui-chat-settings textarea {
  width:100%; min-height:70px; height:var(--chat-editor-height); padding:8px 10px; resize:vertical;
  border:1px solid var(--chat-border); border-radius:8px; font:inherit; line-height:1.65;
  color:inherit; background:var(--dsw-alias-bg-layer-2,Canvas);
}
.ui-chat-settings textarea::placeholder { color:var(--dsw-alias-label-tertiary,var(--chat-muted)); opacity:1 }
.ui-chat-settings textarea:focus { outline:none; border-color:var(--chat-accent); box-shadow:inset 0 0 0 1px var(--chat-accent) }
.ui-chat-settings .chat-hint {
  display:flex; justify-content:space-between; gap:4px 10px; flex-wrap:wrap; align-items:center;
  font-size:12px; color:var(--chat-muted); overflow-wrap:anywhere;
}
.ui-chat-settings .chat-hint span:last-child { white-space:nowrap }
.ui-chat-settings kbd { font:inherit; border:1px solid var(--chat-border); border-radius:4px; padding:0 4px }
.ui-chat-settings footer { display:grid; gap:8px; padding-top:16px; margin-top:auto; flex:none }
.ui-chat-settings button {
  width:100%; min-height:34px; border:0; border-radius:8px; padding:5px 13px; cursor:pointer;
  font:inherit; font-weight:550; background:var(--dsw-alias-button-primary-fill,#101116);
  color:var(--dsw-alias-label-primary-foreground,#fff);
}
.ui-chat-settings .chat-reset {
  min-height:39px; background:var(--dsw-alias-bg-layer-2,Canvas); border:1px solid var(--chat-border);
  font-weight:400; color:inherit;
}
.ui-chat-settings .chat-reset:enabled:hover { background:var(--dsw-alias-interactive-bg-hover,#f5f2ef); opacity:1 }
.ui-chat-settings button:focus-visible { outline:2px solid currentColor; outline-offset:-4px }
.ui-chat-settings button:enabled:hover { opacity:.9 }
.ui-chat-settings button:disabled { opacity:.55; cursor:default }
.ui-chat-settings .chat-error { color:var(--chat-error); margin:0 0 6px; font-size:13px }
.ui-chat-settings .chat-hint .chat-error { margin:0; font-size:inherit }
.ui-chat-settings textarea[aria-invalid=true] { --chat-accent:var(--chat-error); border-color:var(--chat-error) }
.ui-chat-settings .chat-blocked { text-align:center; margin:auto; color:var(--chat-muted) }
.ui-chat-settings .chat-skeleton { overflow:hidden }
.ui-chat-settings .chat-skeleton div {
  --placeholder:var(--dsw-alias-interactive-bg-hover,#eee);
  background:linear-gradient(var(--placeholder),var(--placeholder)) left top / 6em 18px no-repeat,
    linear-gradient(var(--placeholder),var(--placeholder)) left 26px / 100% var(--chat-editor-height) no-repeat;
  height:calc(var(--chat-editor-height) + 67px);
}
.ui-chat-settings .chat-notice {
  position:fixed; top:36px; left:50%; transform:translateX(-50%); border-radius:10px;
  background:#303032; color:white; padding:10px 18px; z-index:1; pointer-events:none;
}
@media (max-width:540px) {
  .ui-chat-settings textarea { font-size:16px }
}
`
