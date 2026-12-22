/** The host mounts this dialog outside the database page's style scope. */
export const RESULT_DIALOG_CSS = `
.dshDbResultDialog.dshDbResultDialog {
  --dsp-surface: var(--dsw-alias-bg-layer-1, #fff);
  --dsp-surface-2: var(--dsw-alias-bg-layer-2, #f7f8fa);
  --dsp-text: var(--dsw-alias-label-primary, #1f2329);
  --dsp-text-2: var(--dsw-alias-label-secondary, #646a73);
  --dsp-text-3: var(--dsw-alias-label-tertiary, #8f959e);
  --dsp-border: var(--dsw-alias-border-l1, #e5e7eb);
  --dsp-border-2: var(--dsw-alias-border-l2, #d6d9df);
  --dsp-accent: var(--dsw-alias-state-business-primary, #4d6bfe);
  --dsp-accent-soft: color-mix(in srgb, var(--dsp-accent) 10%, transparent);
  --dsp-hover: var(--dsw-alias-interactive-bg-hover, rgba(15, 23, 42, 0.045));
  --dsp-radius-sm: 8px;
  --dsp-radius-md: 10px;
  --dsp-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --dsh-db-preview-column-width: 192px;
  --dsh-db-preview-row-height: 36px;
  --dsh-db-preview-scrollbar-height: 12px;
  --dsh-db-preview-height: calc(11 * var(--dsh-db-preview-row-height) + var(--dsh-db-preview-scrollbar-height) + 2px);

  width: min(1060px, 100%);
  max-height: 100%;
  gap: 0;
  padding: 0;
  border: 1px solid var(--dsp-border);
  background: var(--dsp-surface);
  color: var(--dsp-text);
  font-family: var(--dsw-font-family, system-ui, sans-serif);
  font-size: 13px;
  line-height: 1.5;
}
.dshDbResultDialog *, .dshDbResultDialog *::before, .dshDbResultDialog *::after { box-sizing: border-box; }
.dshDbInspectionHeader {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 24px 4px;
}
.dshDbInspectionHeader h2 {
  min-width: 0;
  margin: 0;
  font-family: var(--dsp-font-mono);
  font-size: 17px;
  line-height: 24px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.dshDbInspectionClose.dshDbInspectionClose {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 36px;
  block-size: 36px;
  padding: 0;
}
.dshDbInspectionNavigation {
  flex: none;
  min-width: 0;
  padding: 0 24px;
  border-bottom: 1px solid var(--dsp-border);
}
.dshDbInspectionTabs.dshDbInspectionTabs {
  display: flex;
  gap: 20px;
  padding: 0;
  border-radius: 0;
  background: transparent;
}
.dshDbInspectionTabs > [aria-hidden="true"] { display: none; }
.dshDbInspectionTabs > [role="tab"] {
  height: 40px;
  min-width: 0;
  padding: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  font-size: 13px;
}
.dshDbInspectionTabs > [role="tab"][aria-selected="true"] {
  border-bottom-color: var(--dsp-accent);
  color: var(--dsp-accent);
}
.dshDbInspectionPanel {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 16px 24px 22px;
}
.dshDbInspectionPanel[hidden] { display: none; }
.dshDbInspectionScroll {
  min-height: 0;
  min-width: 0;
  max-height: min(460px, 62vh);
  max-height: min(460px, 62dvh);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: auto;
  scrollbar-color: auto;
  border: 1px solid var(--dsp-border);
  border-radius: var(--dsp-radius-sm);
}
.dshDbInspectionScroll::-webkit-scrollbar { width: 10px; height: var(--dsh-db-preview-scrollbar-height); }
.dshDbInspectionScroll::-webkit-scrollbar-track, .dshDbInspectionScroll::-webkit-scrollbar-corner {
  background: var(--dsw-alias-bg-module-platform, var(--dsp-surface-2));
}
.dshDbInspectionScroll::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 999px;
  background: var(--dsw-alias-border-l4, var(--dsp-text-3)) padding-box;
}
@supports (color: color-mix(in srgb, black, white)) {
  .dshDbInspectionScroll::-webkit-scrollbar-thumb {
    background-color: color-mix(in srgb, var(--dsp-text-2) 60%, transparent);
  }
  .dshDbInspectionScroll::-webkit-scrollbar-thumb:hover {
    background-color: color-mix(in srgb, var(--dsp-text-2) 85%, transparent);
  }
}
.dshDbInspectionTable {
  width: 100%;
  min-width: max-content;
  border-collapse: separate;
  border-spacing: 0;
  color: var(--dsp-text);
  font-size: 12.5px;
  line-height: 18px;
}
.dshDbInspectionTable tr > :first-child {
  border-top-left-radius: var(--dsw-radius-sm, 8px);
  border-bottom-left-radius: var(--dsw-radius-sm, 8px);
}
.dshDbInspectionTable tr > :last-child {
  border-top-right-radius: var(--dsw-radius-sm, 8px);
  border-bottom-right-radius: var(--dsw-radius-sm, 8px);
}
.dshDbInspectionTable th, .dshDbInspectionTable td {
  padding: 9px 10px;
  border-inline-end: 1px solid var(--dsp-border);
  border-block-end: 1px solid var(--dsp-border);
  text-align: start;
  white-space: nowrap;
}
.dshDbInspectionTable thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--dsp-surface-2);
  color: var(--dsp-text-2);
  font-weight: 600;
}
.dshDbInspectionTable :is(th, td):last-child { border-inline-end: 0; }
.dshDbInspectionTable tbody tr:last-child :is(th, td) { border-block-end: 0; }
.dshDbInspectionValue {
  display: block;
  max-width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: inherit;
  text-decoration: none;
  white-space: nowrap;
  cursor: text;
}
.dshDbInspectionValue:hover { background: var(--dsp-hover); }
.dshDbInspectionValue > span { display: block; overflow: hidden; text-overflow: clip; }
.dshDbInspectionFieldTable {
  table-layout: fixed;
  min-width: 700px;
}
.dshDbFieldNameColumn { width: 36%; }
.dshDbFieldTypeColumn { width: 18%; }
.dshDbFieldCommentColumn { width: var(--dsh-db-preview-column-width); }
.dshDbInspectionFieldTable td.dshDbFieldCommentCell { padding: 0; }
.dshDbResultDialog.dshDbRoutineDialog { width: min(620px, 100%); }
.dshDbRoutineDialog .dshDbInspectionHeader { padding-block: 12px; border-block-end: 1px solid var(--dsp-border); }
.dshDbRoutineDetailTable { min-width: 512px; table-layout: fixed; }
.dshDbRoutinePropertyColumn { width: 124px; }
.dshDbRoutineDetailTable :is(th, td) { height: 39px; padding-block: 0; }
.dshDbRoutineDetailTable tbody th { font-weight: 400; }
.dshDbRoutineDetailTable td { padding-inline: 0; }
.dshDbRoutineDetailTable .dshDbInspectionValue { width: 100%; min-height: 38px; padding-inline: 10px; user-select: text; }
.dshDbRoutineDetailTable td[data-code='true'] .dshDbInspectionValue { font-family: var(--dsp-font-mono); }
.dshDbDataGridScroll {
  height: var(--dsh-db-preview-height);
  max-height: none;
  overflow-x: scroll;
}
.dshDbDataGrid {
  table-layout: fixed;
  width: calc(var(--dsh-db-preview-columns) * var(--dsh-db-preview-column-width));
  min-width: 0;
}
.dshDbDataGrid :is(th, td) { height: var(--dsh-db-preview-row-height); padding-block: 0; }
.dshDbDataGrid th { overflow: hidden; text-overflow: clip; }
.dshDbDataGrid td { padding-inline: 0; }
:is(.dshDbDataGrid, .dshDbFieldCommentCell) .dshDbInspectionValue {
  width: 100%;
  height: calc(var(--dsh-db-preview-row-height) - 1px);
  padding-inline: 10px;
  user-select: text;
}
.dshDbInspectionNull { color: var(--dsp-text-2); }
.dshDbInspectionMeta { flex: none; margin: 0; color: var(--dsp-text-2); font-size: 12px; }
.dshDbInspectionState {
  display: grid;
  min-height: 188px;
  place-items: center;
  margin: 0;
  text-align: center;
  color: var(--dsp-text-2);
}
.dshDbInspectionPlaceholder { min-height: 188px; }
.dshDbInspectionSkeleton {
  overflow: hidden;
  border: 1px solid var(--dsp-border);
  border-radius: var(--dsp-radius-sm);
}
.dshDbInspectionSkeleton > div {
  display: grid;
  grid-template-columns: 2fr 1fr 1fr;
  align-items: center;
  gap: 16px;
  min-height: 37px;
  padding: 0 10px;
  border-block-end: 1px solid var(--dsp-border);
}
.dshDbInspectionSkeleton > div:first-child { background: var(--dsp-surface-2); }
.dshDbInspectionSkeleton > div:last-child { border-block-end: 0; }
.dshDbDataGridPlaceholder { height: var(--dsh-db-preview-height); min-height: 0; overflow: hidden; }
.dshDbDataGridPlaceholder .dshDbInspectionSkeleton > div { min-height: var(--dsh-db-preview-row-height); }
.dshDbInspectionSkeleton span {
  width: 64%;
  height: 10px;
  border-radius: 4px;
  background: var(--dsp-hover);
}
@media (max-width: 540px) {
  .dshDbInspectionHeader { padding-inline: 14px; }
  .dshDbInspectionNavigation { padding-inline: 14px; }
  .dshDbInspectionPanel { padding: 12px 14px 16px; }
}
`
