export const TABLE_CATALOG_CSS = `
.dshDbCatalog { min-width: 0; --dsp-control-h: 36px; }
.dshDbCatalogToolbar,
.dshDbCatalogScopeEditor {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}
.dshDbCatalogToolbar > .dshDbCatalogSearch {
  flex: 1 1 220px;
  min-width: 160px;
  max-width: 320px;
  height: var(--dsp-control-h);
}
.dshDbCatalogSearch input { min-width: 0; height: 100%; font-size: 13px; }
.dshDbCatalogToolbar .dshDbSelect { width: auto; min-width: 112px; max-width: 180px; }
.dshDbCatalogToolbar > .dshDbCatalogScopeButton { gap: 9px; margin-inline-start: auto; }
.dshDbCatalogScopeButton > span { color: var(--dsp-text-2); }
.dshDbCatalogScopeButton > strong {
  padding-inline-start: 9px;
  border-inline-start: 1px solid var(--dsp-border);
  font-weight: 600;
  line-height: 16px;
}
.dshDbCatalogScopeEditor {
  margin-top: 8px;
  padding-block: 8px;
  border-bottom: 1px solid var(--dsp-border);
  color: var(--dsp-text-2);
  font-size: 13px;
}
.dshDbCatalogScopeEditor > span { white-space: nowrap; }
.dshDbCatalogModes {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--dsp-border);
  border-radius: 8px;
  background: var(--dsp-surface-2);
}
.dshDbCatalogModes label { position: relative; display: block; border-radius: 5px; white-space: nowrap; }
.dshDbCatalogModes label span { display: block; padding: 3px 9px; }
.dshDbCatalogModes label:has(input:checked) {
  background: var(--dsp-surface);
  color: var(--dsp-text);
  box-shadow: 0 0 0 1px var(--dsp-border);
  font-weight: 600;
}
.dshDbCatalogModes label:has(input:focus-visible) { outline: 2px solid var(--dsp-accent); outline-offset: 2px; }
.dshDbCatalogModes input { position: absolute; opacity: 0; inset: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
.dshDbCatalogModes input:disabled { cursor: default; }
.dshDbCatalogScopeActions { display: flex; align-items: center; gap: 8px; margin-inline-start: auto; }
.dshDbCatalogCount { margin: 10px 0 0; padding: 0 0 8px; color: var(--dsp-text-2); font-size: 13px; line-height: 20px; }
.dshDbCatalogTable { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; font-size: 13px; }
.dshDbCatalogTable :is(th, td) {
  box-sizing: border-box;
  padding: 0 10px;
  text-align: start;
  vertical-align: middle;
  border-bottom: 1px solid var(--dsp-border);
}
.dshDbCatalogTable thead th { height: 36px; font-size: 12px; font-weight: 600; color: var(--dsp-text-2); background: var(--dsp-surface-2); }
.dshDbCatalogTable thead th:first-child { border-start-start-radius: 6px; }
.dshDbCatalogTable thead th:last-child { border-start-end-radius: 6px; }
.dshDbCatalogTable tbody :is(th, td) { height: 44px; font-weight: 400; }
.dshDbCatalogTable tbody tr:hover > * { background: var(--dsp-hover); }
.dshDbCatalogTable .dshDbCatalogCheckboxCell { width: 40px; }
.dshDbCatalogCheckbox { width: 15px; height: 15px; margin: 0; vertical-align: middle; accent-color: var(--dsp-accent); }
.dshDbCatalogCheckbox:focus-visible { outline: 2px solid var(--dsp-accent); outline-offset: 2px; }
.dshDbCatalogTable .dshDbCatalogName { width: 38%; }
.dshDbCatalogTable .dshDbCatalogType { width: 80px; }
.dshDbCatalogTable .dshDbCatalogActions { width: 108px; text-align: end; }
.dshDbCatalogTable .dshDbCatalogActions > div { display: flex; align-items: center; justify-content: flex-end; }
.dshDbCatalogName code,
.dshDbCatalogComment span { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.dshDbCatalogName code { font: 13px/1.45 var(--dsp-font-mono); }
.dshDbCatalogComment span { color: var(--dsp-text-2); }
.dshDbRoutineTrigger {
  display: block;
  max-width: 100%;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  text-align: start;
  cursor: pointer;
}
.dshDbRoutineTrigger:focus-visible { outline: 2px solid var(--dsp-accent); outline-offset: 3px; }
.dshDbCatalogState { margin-block-start: 38px; }
.dshDbCatalogSkeleton > div {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(0, .38fr) minmax(0, 1.5fr);
  align-items: center;
  gap: 12px;
  min-height: 44px;
  padding-inline: 10px;
  border-bottom: 1px solid var(--dsp-border);
}
.dshDbCatalogSkeleton > div:first-child { min-height: 36px; background: var(--dsp-surface-2); }
.dshDbCatalogSkeleton span { width: 80%; height: 8px; border-radius: 4px; background: var(--dsp-hover); }
.dshDbCatalogSkeleton > div:nth-child(even) span:first-child { width: 65%; }
.dshDbCatalogSrOnly { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 700px) {
  .dshDbCatalogToolbar > .dshDbCatalogSearch { flex-basis: 100%; max-width: none; }
  .dshDbCatalogToolbar > .dshDbCatalogScopeButton { margin-inline-start: 0; }
  .dshDbCatalogTable .dshDbCatalogComment { display: none; }
  .dshDbCatalogTable .dshDbCatalogName { width: auto; }
  .dshDbCatalogTable .dshDbCatalogType { width: 54px; padding-inline: 4px; }
  .dshDbCatalogTable .dshDbCatalogActions { width: 90px; padding-inline: 4px; }
  .dshDbCatalogActions button { padding-inline: 5px; }
  .dshDbCatalogTable .dshDbCatalogCheckboxCell { width: 32px; padding-inline: 6px; }
}
`
