/**
 * 数据库面板私有样式。骨架走 shared/panel-ui，颜色走宿主语义 token。
 * @module dsh-db/client/styles
 */

import { PANEL_CSS } from '../panel-ui/styles.js'
import { RESULT_DIALOG_CSS } from './result-dialog-styles.js'
import { PROMPT_CSS } from './prompt-styles.js'
import { TABLE_CATALOG_CSS } from './table-catalog-styles.js'

const STYLE_ID = 'dsh-db-styles'

export const STYLE_TEXT = PANEL_CSS + PROMPT_CSS + TABLE_CATALOG_CSS + RESULT_DIALOG_CSS + `
.dshDbBack {
  display: grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid var(--dsp-border);
  border-radius: 8px;
  background: var(--dsp-surface);
  color: var(--dsp-text-2);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.dshDbBack:hover { border-color: var(--dsp-accent-line); color: var(--dsp-accent); }

/* ---- 连接卡片 ---- */
.dshDbLandingPage {
  container: dsh-db-landing / inline-size;
  --dsh-db-landing-width: 1120px;
}
.dshDbHeaderRow { display: flex; align-items: center; width: 100%; min-width: 0; }
.dshDbLandingHeader.dsp-header, .dshDbLandingMain.dsp-content {
  --dsh-db-landing-inset: 22px;
  padding-inline: max(var(--dsh-db-landing-inset), var(--dsh-frame-leading-clearance, 0px))
    max(var(--dsh-db-landing-inset), var(--dsh-frame-trailing-clearance, 0px));
}
.dshDbLandingHeader.dsp-header {
  min-height: 0;
  padding-block: max(16px, var(--dsh-frame-top-clearance, 0px)) 16px;
}
.dshDbLandingHeader .dsp-title { font-size: 18px; line-height: 28px; }
.dshDbLandingHeader .dshDbHeaderRow {
  max-width: var(--dsh-db-landing-width);
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.dshDbLandingHeader .dshDbHeaderActions {
  max-width: 100%;
  margin-inline-start: auto;
  -webkit-app-region: no-drag;
}
.dshDbLandingMain.dsp-content { flex: 1; padding-block: 12px 24px; }
@container dsh-db-landing (max-width: 460px) {
  .dshDbLandingHeader.dsp-header, .dshDbLandingMain.dsp-content { --dsh-db-landing-inset: 16px; }
}
.dshDbLanding {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: var(--dsh-db-landing-width);
}
.dshDbConnGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 264px), 1fr));
  gap: 12px;
}
.dshDbConnTileWrap { position: relative; display: flex; min-width: 0; }
.dshDbConnTile, .dshDbCardSkeleton {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: 36px 40px 27px;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l4, var(--dsp-border-2));
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsp-surface-2);
}
.dshDbConnTile {
  color: inherit;
  font: inherit;
  text-align: start;
  text-decoration: none;
  cursor: pointer;
}
.dshDbConnTile:hover:not(:disabled) { background: var(--dsp-hover); }
.dshDbConnTile:disabled { cursor: default; }
.dshDbConnTileHead { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dshDbConnGlyph { display: grid; place-items: center; flex: none; width: 36px; height: 36px; color: var(--dsp-text-2); }
.dshDbConnTileName, .dshDbConnTileMeta, .dshDbConnTileScope {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshDbConnTileName { flex: 1; font-size: 14px; font-weight: 600; line-height: 20px; }
.dshDbConnTileMeta { align-self: start; font: 12px/20px var(--dsp-font-mono); color: var(--dsp-text-2); }
.dshDbConnTileScope {
  align-self: stretch;
  padding-block-start: 8px;
  padding-inline-end: 30px;
  border-block-start: 1px solid color-mix(in srgb, var(--dsw-alias-border-l3, var(--dsp-border-2)) 65%, transparent);
  font-size: 12px;
  line-height: 18px;
  color: var(--dsp-text-2);
}
.dshDbConnState { display: inline-flex; align-items: center; flex: none; gap: 5px; font-size: 12px; color: var(--dsp-text-2); }
.dshDbConnState::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--dsp-text-3); }
.dshDbConnState[data-enabled="true"]::before { background: var(--dsp-ok); }
.dshDbConnMenuAnchor.dshDbConnMenuAnchor { position: absolute; inset-inline-end: 13px; inset-block-end: 10px; }
.dshDbConnMenuBtn.dshDbConnMenuBtn { width: 24px; height: 24px; padding: 0; color: var(--dsp-text-2); }
.dshDbConnEmpty {
  display: grid;
  min-height: 340px;
  place-items: center;
  margin: 0;
  color: var(--dsp-text-2);
  font-size: 14px;
  text-align: center;
}
.dshDbConnNoMatch { min-height: 180px; }
.dshDbConnToolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.dshDbConnToolbar input { width: min(280px, 100%); }
.dshDbConnToolbar .dshDbSelect { width: 120px; }
.dshDbCardSkeleton > span { width: min(60%, 136px); height: 9px; border-radius: 4px; background: var(--dsp-hover); }
.dshDbCardSkeleton > span:first-child { width: min(45%, 100px); height: 12px; }
.dshDbCardSkeleton > span:last-child { width: min(55%, 120px); }

/* ---- 内容区 ---- */
.dshDbMain { gap: 20px; }
.dshDbDetailHeader.dsp-header { min-height: 76px; padding: 24px 32px 12px; border-bottom: 0; }
.dshDbDetailHeader .dsp-title { font-size: 24px; }
.dshDbLineTabs.dshDbDetailTabs {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 24px;
  padding: 0 32px;
  border-bottom: 1px solid var(--dsp-border);
  border-radius: 0;
  background: var(--dsp-surface);
}
.dshDbDetailTabs > [aria-hidden="true"] { display: none; }
.dshDbDetailTabs > [role="tab"] {
  min-width: 0;
  height: 48px;
  padding: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  font-weight: 550;
  white-space: nowrap;
}
.dshDbDetailTabs > [role="tab"][aria-selected="true"] { border-bottom-color: var(--dsp-accent); color: var(--dsp-accent); }
.dshDbDetailMain.dsp-content { flex: 1; gap: 0; padding: 24px 32px 30px; background: var(--dsp-surface); }
.dshDbDetailMain .dshDbCatalogToolbar > .dshDbCatalogSearch { max-width: none; }
.dshDbDetailMain .dshDbCatalogSearch input::placeholder { opacity: 1; color: var(--dsp-text-2); }
.dshDbDetailMain .dshDbCatalogTable thead th, .dshDbResultDialog .dshDbInspectionTable thead th {
  background: var(--dsw-alias-bg-module-platform, var(--dsp-surface-2));
}
.dshDbSettingsHeading, .dshDbConnectionSettings dl > div, .dshDbSettingsRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.dshDbSettingsHeading { margin-block: 12px 0; padding-bottom: 14px; flex-wrap: wrap; }
.dshDbSettingsHeading h2 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.dshDbConnectionSettingActions { display: flex; flex: none; gap: 8px; }
.dshDbConnectionSettings dl { margin: 0; border-top: 1px solid var(--dsp-border); }
.dshDbConnectionSettings dl > div {
  min-height: 46px;
  border-bottom: 1px solid var(--dsp-border);
  padding: 8px 0;
}
.dshDbConnectionSettings dt { flex: none; color: var(--dsp-text-2); }
.dshDbConnectionSettings dd { min-width: 0; margin: 0; text-align: end; overflow-wrap: anywhere; font-family: var(--dsp-font-mono); }
.dshDbSettingsRemoval { margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--dsp-border); }
.dshDbSettingsDelete.dshDbSettingsDelete {
  color: var(--dsw-alias-state-error-label, var(--dsp-danger));
}
.dshDbSettingsDelete.dshDbSettingsDelete:hover:not(:disabled) { background: var(--dsp-danger-soft); }
@media (max-width: 640px) {
  .dshDbDetailHeader.dsp-header { min-height: 64px; padding: 16px 16px 8px; }
  .dshDbLineTabs.dshDbDetailTabs { padding-inline: 16px; gap: 16px; }
  .dshDbDetailTabs > [role="tab"] { height: 42px; font-size: 13px; }
  .dshDbDetailMain.dsp-content { padding: 16px 12px 24px; }
}
.dshDbEmpty { margin: 0; padding: 18px 12px; text-align: center; font-size: 12.5px; line-height: 1.6; color: var(--dsp-text-2); }
.dshDbToast {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 40;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: min(420px, calc(100% - 48px));
  padding: 12px 14px;
  border: 1px solid var(--dsp-border);
  border-radius: 12px;
  background: var(--dsp-surface);
  box-shadow: var(--dsp-shadow-lg);
  animation: dshDbToastIn 0.18s ease-out;
}
.dshDbToast[data-tone="ok"] { border-color: color-mix(in srgb, var(--dsp-ok) 34%, transparent); }
.dshDbToast[data-tone="error"] { border-color: color-mix(in srgb, var(--dsp-danger) 34%, transparent); }
.dshDbToastIcon { display: inline-flex; flex: none; margin-top: 1px; color: var(--dsp-ok); }
.dshDbToast[data-tone="error"] .dshDbToastIcon { color: var(--dsp-danger); }
.dshDbToastText { flex: 1; min-width: 0; font-size: 12.5px; line-height: 1.55; color: var(--dsp-text); overflow-wrap: anywhere; }
.dshDbToastClose {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsp-text-2);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.dshDbToastClose:hover { background: var(--dsp-hover); color: var(--dsp-text); }
@keyframes dshDbToastIn {
  from { opacity: 0; transform: translate(-50%, -48%) scale(0.98); }
  to { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}

/* ---- 宿主原语组合的 Select（宿主没有打包 Select） ---- */
.dshDbSelectRoot { display: contents; }
.dshDbSelect {
  box-sizing: border-box;
  position: relative;
  anchor-name: var(--dsh-db-select-anchor);
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  height: var(--dsp-control-h);
  padding: 0 30px 0 12px;
  border: 1px solid var(--dsp-border-2);
  border-radius: 8px;
  background: var(--dsp-surface);
  color: var(--dsp-text);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.dshDbSelect:hover { border-color: var(--dsp-text-3); }
.dshDbSelect[aria-expanded="true"] { border-color: var(--dsp-accent); }
.dshDbSelect:disabled { opacity: 0.55; cursor: not-allowed; }
.dshDbSelectValue { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshDbSelectChevron {
  position: absolute;
  right: 10px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  color: var(--dsp-text-3);
  transition: transform 0.15s ease;
}
.dshDbSelect[aria-expanded="true"] .dshDbSelectChevron { transform: translateY(-50%) rotate(180deg); }
.dshDbSelectPanel {
  position: fixed;
  z-index: 1300;
  position-anchor: var(--dsh-db-select-anchor);
  position-area: none;
  top: max(12px, calc(anchor(bottom) + 6px));
  bottom: 12px;
  left: max(12px, anchor(left));
  right: 12px;
  justify-self: start;
  align-self: start;
  margin: 0;
  width: max-content;
  height: fit-content;
  min-width: min(anchor-size(width), calc(100vw - 24px));
  position-try-fallbacks: --dsh-db-select-above;
}
@position-try --dsh-db-select-above {
  top: 12px;
  bottom: max(12px, calc(anchor(top) + 6px));
  align-self: end;
}
.dshDbSelectList {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 288px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--dsp-border-2);
  border-radius: 10px;
  background: var(--dsp-surface);
  box-shadow: var(--dsp-shadow-lg);
}
.dshDbSelectOption {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsp-text);
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.dshDbSelectOption[data-active="true"] { background: var(--dsp-hover); }
.dshDbSelectOption[data-selected="true"] { color: var(--dsp-accent); }
.dshDbSelectOption[aria-disabled="true"] { opacity: 0.6; cursor: not-allowed; }
.dshDbSelectOptionText { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 1px; }
.dshDbSelectOptionHint { font-size: 11px; color: var(--dsp-text-3); }
.dshDbSelectOptionCheck { display: flex; flex: none; width: 12px; color: var(--dsp-accent); }
.dshDbMultiSelectPanel {
  width: min(178px, calc(100vw - 24px));
  position-try-fallbacks: --dsh-db-select-end, --dsh-db-select-above, --dsh-db-select-above-end;
}
@position-try --dsh-db-select-end {
  left: 12px;
  right: max(12px, anchor(right));
  justify-self: end;
}
@position-try --dsh-db-select-above-end {
  top: 12px;
  bottom: max(12px, calc(anchor(top) + 6px));
  left: 12px;
  right: max(12px, anchor(right));
  align-self: end;
  justify-self: end;
}
.dshDbMultiSelectPanel .dshDbSelectList:focus { outline: 0; }
.dshDbMultiSelectPanel .dshDbSelectOptionText { overflow-wrap: anywhere; }
.dshDbSelectPanel[data-legacy-layout] {
  position-anchor: auto;
  position-try-fallbacks: none;
  top: var(--dsh-db-select-top);
  left: var(--dsh-db-select-left);
  right: auto;
  bottom: auto;
  min-width: var(--dsh-db-select-min-width);
  max-width: var(--dsh-db-select-max-width);
}
.dshDbSelectPanel[data-legacy-layout] > .dshDbSelectList {
  box-sizing: border-box;
  max-height: var(--dsh-db-select-max-height);
}
.dshDbSelectPanel[data-legacy-layout] .dshDbSelectOptionText { overflow-wrap: anywhere; }
.dshDbMultiSelectCheck {
  display: grid;
  place-items: center;
  flex: none;
  width: 14px;
  height: 14px;
  border: 1px solid var(--dsp-text-3);
  border-radius: 3px;
}
.dshDbSelectOption[data-selected="true"] .dshDbMultiSelectCheck {
  background: var(--dsp-accent);
  border-color: var(--dsp-accent);
  color: #fff;
}

/* ---- 图表工具栏 ---- */
.dshDbChartWrapper { display: flex; flex-direction: column; gap: 14px; width: 100%; }
.dshDbChartToolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  padding: 14px 16px;
  border: 1px solid var(--dsp-border);
  border-radius: 10px;
  background: var(--dsp-surface-2);
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsp-text-2);
}
.dshDbChartTypeGroup { display: inline-flex; align-items: center; gap: 2px; padding: 2px; border: 1px solid var(--dsp-border); border-radius: 8px; background: var(--dsp-surface); }
.dshDbChartTypeBtn {
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsp-text-2);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.dshDbChartTypeBtn:hover { background: var(--dsp-hover); color: var(--dsp-text); }
.dshDbChartTypeBtn[data-active="true"] { background: var(--dsp-accent-soft); color: var(--dsp-accent); font-weight: 600; }
.dshDbChartTypeDivider { width: 1px; height: 14px; margin: 0 2px; align-self: center; background: var(--dsp-border); }
.dshDbChartFilterItem { display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 18px; color: var(--dsp-text-2); }
.dshDbChartFilterItem > label { font-size: 12px; line-height: 18px; color: var(--dsp-text-2); }
.dshDbChartFilterItem .dshDbSelect { width: auto; min-width: 120px; height: 30px; padding: 0 26px 0 8px; font-size: 12px; }
.dshDbChartFilterItem .dshDbSelectChevron { right: 8px; }
.dshDbChartFilterItem .dshDbChartMetricSelect { width: 142px; }
.dshDbChartContainer { width: 100%; height: clamp(300px, 42vh, 420px); min-height: 260px; }

/* ---- 空状态 ---- */

/* ---- 弹层 ---- */
.dshDbConnectionDialog[role="dialog"] {
  --dsp-accent: var(--dsw-alias-state-business-primary, #4d6bfe);
  width: min(480px, 100%);
  max-height: 100%;
  padding: 0;
}
.dshDbConnectionForm { display: flex; flex-direction: column; min-height: 0; }
.dshDbConnectionDialogHead,
.dshDbConnectionDialogFoot {
  display: flex;
  align-items: center;
  flex: none;
  gap: 8px;
  padding: 14px 24px;
  border-color: var(--dsw-alias-border-l3, #dadde2);
  border-style: solid;
}
.dshDbConnectionDialogHead { justify-content: space-between; border-width: 0 0 1px; }
.dshDbConnectionDialogHead h2 {
  margin: 0;
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dshDbConnectionDialogClose { width: 32px; min-width: 32px; padding: 0; }
.dshDbConnectionFields {
  display: grid;
  align-content: start;
  gap: 12px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 18px 24px 20px;
}
.dshDbConnectionField { display: grid; gap: 4px; min-width: 0; }
.dshDbConnectionFieldLabel {
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.dshDbConnectionField input[aria-invalid="true"] { color: var(--dsw-alias-label-primary); }
.dshDbConnectionField[data-invalid="true"] .dshDbInput {
  --dsh-db-focus: var(--dsw-alias-state-error-primary, #cc3146);
  border-color: var(--dsh-db-focus);
}
.dshDbConnectionFieldFeedback { margin: 0; color: var(--dsw-alias-state-error-label, #b8283c); font-size: 12px; line-height: 18px; }
.dshDbPasswordField { display: grid; position: relative; }
.dshDbPasswordField .dshDbPasswordInput { padding-inline-end: 54px; }
.dshDbPasswordField input::placeholder { color: var(--dsw-alias-label-secondary); }
.dshDbPasswordClear {
  position: absolute;
  inset-inline-end: 3px;
  inset-block-start: 50%;
  transform: translateY(-50%);
  white-space: nowrap;
}
.dshDbConnectionCheck {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
}
.dshDbConnectionCheck input { margin: 0; width: 16px; height: 16px; accent-color: var(--dsw-alias-label-link, #3068dc); }
.dshDbConnectionDialogFoot { border-width: 1px 0 0; }
.dshDbConnectionDialogFoot > button { min-width: 76px; }
.dshDbConnectionDialogFoot > button:first-child { margin-inline-end: auto; }
@media (max-width: 420px) {
  .dshDbConnectionDialogHead, .dshDbConnectionDialogFoot, .dshDbConnectionFields { padding-inline: 16px; }
  .dshDbConnectionDialogFoot > button { min-width: 0; flex-shrink: 0; }
}
.dshDbConfirm { width: min(440px, 100%); }
.dshDbDangerBtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: 8px;
  background: var(--dsp-danger);
  color: #fff;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.dshDbDangerBtn:hover:not(:disabled) { filter: brightness(0.95); }
.dshDbDangerBtn:disabled { opacity: 0.55; cursor: not-allowed; }

@media (max-width: 600px) {
  .dshDbToast { width: calc(100% - 24px); }
}

/* ---- 对话内图表卡片（独立于面板，token 自带兜底） ---- */
.dshDbTurnCharts { display: flex; flex-direction: column; gap: 10px; margin: 14px 0 2px; }
.dshDbTurnCharts .dshDbChatChartCard { margin: 0; }
.dshDbTurnChartItem { min-width: 0; }
.dshDbChatChartCard {
  --db-text: var(--dsw-alias-label-primary, #f4f4f5);
  --db-text-secondary: var(--dsw-alias-label-secondary, #a1a1aa);
  --db-border: var(--dsw-alias-border-l1, rgba(255, 255, 255, 0.08));
  --db-accent: var(--dsw-alias-state-business-primary, #4d6bfe);
  --db-danger: var(--dsw-alias-state-error-primary, #f87171);
  --db-ok: var(--dsw-alias-state-success-primary, #34d399);

  position: relative;
  margin: 14px 0;
  background: var(--dsw-alias-markdown-code-block, rgba(255, 255, 255, 0.03));
  border: 1px solid var(--db-border);
  border-radius: var(--dsw-radius-lg, 10px);
  overflow: hidden;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif);
  transition: border-color 0.16s ease, background 0.16s ease;
}
.dshDbChatChartCard.dshDbChatChartError { border-color: var(--db-danger); background: color-mix(in srgb, var(--db-danger) 8%, transparent); }
.dshDbChatChartHead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  background: transparent;
  border-bottom: 1px solid var(--db-border);
}
.dshDbChatChartHeading { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dshDbChatChartTitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  line-height: 20px;
  font-weight: 600;
  color: var(--db-text);
}
.dshDbChatChartActions { display: flex; align-items: center; gap: 4px; flex: none; }
.dshDbChatChartBtn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  color: var(--db-text-secondary);
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.dshDbChatChartBtn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.07)); border-color: var(--db-border); color: var(--db-text); }
.dshDbChatChartBtn svg { flex-shrink: 0; opacity: 0.9; }
.dshDbChatChartBody { padding: 10px 12px 14px; }
.dshDbChatChartContainer { width: 100%; height: clamp(280px, 40vh, 380px); min-height: 240px; }
.dshDbChatChartEmpty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 120px;
  color: var(--db-text-secondary);
  font-size: 12px;
  line-height: 18px;
}
/* Chromium 92 把 outline 画成直角。输入框只在圆角外壳上着色，不叠加原生输入框的焦点线。 */
.dshDbPromptField .dsp-textarea:focus,
.dshDbInput:focus-within,
.dshDbPage .dsp-select:focus,
.dshDbSelect[aria-expanded="true"],
.dshDbPage .dshDbSelect:focus-visible,
.dshDbResultDialog .dshDbSelect:focus-visible {
  outline: var(--dsh-db-outline, none);
  outline-offset: -2px;
  border-color: var(--dsh-db-focus, var(--dsp-accent));
  box-shadow: inset 0 0 0 1px var(--dsh-db-focus, var(--dsp-accent));
}
.dshDbInput > input:focus { outline: none; box-shadow: none; }

/* 键盘聚焦时沿用控件圆角。弹窗由宿主挂载在页面外，需单独限定作用域。 */
:is(.dshDbPage, .dshDbPromptDialog, .dshDbConnectionDialog, .dshDbResultDialog) button:focus-visible,
.dshDbCatalogModes input:focus-visible + span,
.dshDbChatChartBtn:focus-visible {
  outline: var(--dsh-db-outline, none);
  outline-offset: -2px;
  box-shadow: inset 0 0 0 2px var(--dsh-db-focus, var(--dsp-accent));
}
.dshDbChatChartBtn { --dsh-db-focus: var(--db-accent); }
.dshDbHeaderActions button:last-child,
.dshDbLocalActions button[type="submit"],
.dshDbPromptForm button[type="submit"],
.dshDbConnectionForm button[type="submit"],
.dshDbDangerBtn { --dsh-db-focus: currentColor; }
.dshDbPage button[role="switch"]:focus-visible,
.dshDbCatalogCheckbox:focus-visible,
.dshDbConnectionCheck input:focus-visible,
.dshDbInspectionScroll:focus-visible {
  outline: var(--dsh-db-outline, none);
  outline-offset: -2px;
  box-shadow: 0 0 0 2px var(--dsp-accent);
}
@media (forced-colors: active) {
  .dshDbPage, .dshDbPromptDialog, .dshDbConnectionDialog, .dshDbResultDialog, .dshDbChatChartBtn {
    --dsh-db-outline: 2px solid Highlight;
  }
}

/* 旧浏览器接受含 color-mix 的变量，但在使用时整条声明失效。 */
@supports not (color: color-mix(in srgb, black, white)) {
  .dshDbPage.dsp-page, [data-ds-dark-theme] .dshDbPage.dsp-page, .dshDbResultDialog.dshDbResultDialog {
    --dsp-accent-line: var(--dsw-alias-border-l4, var(--dsp-border-2));
    --dsp-accent-soft: var(--dsp-hover);
    --dsp-danger-soft: var(--dsp-hover);
  }
  .dshDbConnTileScope { border-block-start: 1px solid var(--dsp-border); }
  .dshDbToast[data-tone="ok"] { border-color: var(--dsp-ok); }
  .dshDbToast[data-tone="error"] { border-color: var(--dsp-danger); }
  .dshDbChatChartCard.dshDbChatChartError { background: var(--dsw-alias-bg-layer-1, transparent); }
}
`

export function installDbStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  if (document.getElementById(STYLE_ID) !== null) return () => {}
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLE_TEXT
  document.head.append(style)
  return () => { style.remove() }
}
