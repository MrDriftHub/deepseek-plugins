export const PROMPT_CSS = `
.dshDbPromptDialog[role="dialog"] {
  width: min(680px, 100%);
  max-height: 100%;
  padding: 0;
  border: 1px solid var(--dsp-border);
  border-radius: 16px;
  background: var(--dsp-surface);
  color: var(--dsp-text);
  box-shadow: var(--dsp-shadow-lg);
}
.dshDbPromptForm {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.dshDbPromptForm .dsp-modal-head { padding-bottom: 16px; }
.dshDbPromptForm .dsp-modal-title { font-size: 17px; line-height: 26px; }
.dshDbPromptForm .dsp-modal-desc { color: var(--dsp-text-3); line-height: 20px; }
.dshDbPromptForm .dsp-modal-close { margin: -2px -6px 0 0; }
.dshDbPromptForm .dsp-modal-body { gap: 17px; padding-block: 19px 22px; }
.dshDbPromptForm .dsp-modal-foot { background: var(--dsp-surface); flex-wrap: wrap; }
.dshDbPromptForm .dshDbRestore {
  margin-inline-end: auto;
  padding-inline: 0 6px;
  color: var(--dsp-text-2);
  font-size: 13px;
}
.dshDbPromptForm .dsp-modal-foot > button:last-child { min-width: 66px; }
.dshDbPromptForm .dshDbEmpty { padding-block: 96px; }
.dshDbPromptSkeleton > div { margin-top: 27px; height: 88px; background: var(--dsp-hover); border-radius: 10px; }
.dshDbPromptSkeleton > div:first-child { height: 218px; }
.dshDbPromptSkeleton > div + div { margin-top: 44px; }
.dshDbPromptField {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px 8px;
  align-items: center;
  flex: none;
  min-width: 0;
  line-height: 21px;
  font-size: 13px;
}
.dshDbPromptField label { font-weight: 600; }
.dshDbPromptField small {
  grid-area: 1 / 2;
  color: var(--dsp-text-3);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 17px;
}
.dshDbPromptField kbd { font: inherit; border: 1px solid var(--dsp-border-2); border-radius: 4px; padding: 0 4px; }
.dshDbPromptField .dsp-textarea {
  display: block;
  box-sizing: border-box;
  grid-column: 1 / -1;
  min-width: 0;
  height: 88px;
  min-height: 72px;
  font-size: 14px;
  line-height: 23px;
}
.dshDbPromptField .dsp-textarea::placeholder { opacity: 1; }
.dshDbGlobalGuide .dsp-textarea { height: 218px; line-height: 24px; }
.dshDbSettingsPanel { flex: 1 0 auto; }
.dshDbSettingsPanel:not([hidden]) { display: flex; flex-direction: column; }
.dshDbConnectionSettings {
  display: flex;
  flex: 1;
  flex-direction: column;
  width: min(564px, 100%);
  margin: -10px auto -2px;
  font-size: 14px;
}
.dshDbInfoLink, .dshDbInfoBack {
  background: transparent;
  border: none;
  font: inherit;
  color: inherit;
  padding: 0;
  cursor: pointer;
}
.dshDbInfoBack { align-self: flex-start; color: var(--dsp-text-2); padding: 6px 0; }
.dshDbInfoLink, .dshDbSettingsAccess { min-height: 52px; border-bottom: 1px solid var(--dsp-border); }
.dshDbInfoLink span:first-child { flex: none; font-weight: 500; }
.dshDbInfoLink span:last-child {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--dsp-text-2);
  text-align: end;
}
.dshDbInfoLink svg { flex: none; }
.dshDbInfoLink:hover span:last-child, .dshDbInfoBack:hover { color: var(--dsp-accent); }
.dshDbLocalPrompts { display: flex; flex-direction: column; flex: 1; gap: 16px; padding-top: 24px; }
.dshDbLocalPrompts .dshDbPromptField { row-gap: 5px; font-size: 14px; }
.dshDbLocalPrompts small { grid-area: 3 / 1 / auto / -1; text-align: right; line-height: 18px; }
.dshDbLocalPrompts .dsp-textarea {
  height: 106px;
  min-height: 84px;
  border-radius: 8px;
  border-color: var(--dsw-alias-border-l3, var(--dsp-border-2));
  padding: 8px 10px;
}
.dshDbLocalGuide .dsp-textarea { height: clamp(136px, 100vh - 617px, 330px); min-height: 136px; }
.dshDbLocalActions { margin-top: auto; padding-top: 8px; display: flex; gap: 8px; }
.dshDbLocalActions button { height: 34px; border-radius: 8px; min-width: 76px; }
.dshDbLocalActions button:last-child { flex: 1; }
@media (max-width: 640px) {
  .dshDbConnectionSettings { margin: -8px auto -6px; width: calc(100% - 8px); }
  .dshDbLocalPrompts { padding-top: 19px; }
  .dshDbLocalPrompts .dsp-textarea { height: 116px; }
  .dshDbLocalGuide .dsp-textarea { height: clamp(136px, 100vh - 620px, 300px); }
  .dshDbPromptForm .dsp-modal-foot { gap: 4px; padding-inline: 12px; }
  .dshDbPromptForm .dsp-modal-foot > button { padding-inline: 8px; }
}
`
