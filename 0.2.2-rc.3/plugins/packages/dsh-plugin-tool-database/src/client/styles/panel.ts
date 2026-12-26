/**
 * 数据库面板基础布局。
 *
 * 只负责「形」：页面骨架、间距、圆角、描边、表格、表单、空状态与弹层。
 * 颜色全部取自宿主 `--dsw-alias-*` 语义 token，所以浅色 / 深色 / 跟随系统
 * 由宿主统一切换，插件不持有第二套主题开关，也不硬编码品牌色。
 *
 * 用法：在插件的样式模块里把 `PANEL_CSS` 拼到自己的 CSS 前面，然后使用
 * `dsp-` 前缀的类名搭骨架；插件私有样式继续用自己的前缀。
 *
 * 约定：
 * - 所有规则都挂在 `.dsp-*` 下，不写全局 reset，不碰宿主 DOM；
 * - 颜色只允许通过 `--dsp-*` 间接引用宿主 token；
 * - 圆角、阴影、控件高度、间距都在 `.dsp-page` 上声明，便于逐插件微调。
 *
 * @module dsh-db/client/styles/panel
 */

export const PANEL_CSS = `
.dsp-page, .dshDbPromptDialog {
  --dsp-bg: var(--dsw-alias-bg-base, #ffffff);
  --dsp-surface: var(--dsw-alias-bg-layer-1, #ffffff);
  --dsp-surface-2: var(--dsw-alias-bg-layer-2, #f7f8fa);
  --dsp-surface-3: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-2, #f7f8fa));
  --dsp-hover: var(--dsw-alias-interactive-bg-hover, rgba(15, 23, 42, 0.045));
  --dsp-text: var(--dsw-alias-label-primary, #1f2329);
  --dsp-text-2: var(--dsw-alias-label-secondary, #646a73);
  --dsp-text-3: var(--dsw-alias-label-tertiary, #8f959e);
  --dsp-border: var(--dsw-alias-border-l1, rgba(31, 35, 41, 0.09));
  --dsp-border-2: var(--dsw-alias-border-l2, rgba(31, 35, 41, 0.16));
  --dsp-accent: var(--dsw-alias-state-business-primary, #4d6bfe);
  --dsp-ok: var(--dsw-alias-state-success-primary, #1f8a4c);
  --dsp-warn: var(--dsw-alias-state-warn-primary, #b45309);
  --dsp-danger: var(--dsw-alias-state-error-primary, #d93025);
  --dsp-accent-soft: color-mix(in srgb, var(--dsp-accent) 10%, transparent);
  --dsp-accent-line: color-mix(in srgb, var(--dsp-accent) 28%, transparent);
  --dsp-ok-soft: color-mix(in srgb, var(--dsp-ok) 10%, transparent);
  --dsp-warn-soft: color-mix(in srgb, var(--dsp-warn) 12%, transparent);
  --dsp-danger-soft: color-mix(in srgb, var(--dsp-danger) 10%, transparent);
  --dsp-radius-sm: 8px;
  --dsp-radius-md: 10px;
  --dsp-radius-lg: 14px;
  --dsp-radius-xl: 16px;
  --dsp-control-h: 40px;
  --dsp-shadow-xs: 0 1px 2px rgba(16, 24, 40, 0.05);
  --dsp-shadow-sm: 0 1px 3px rgba(16, 24, 40, 0.1), 0 1px 2px rgba(16, 24, 40, 0.06);
  --dsp-shadow-lg: 0 24px 64px -16px rgba(15, 23, 42, 0.28);
  --dsp-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
}
.dsp-page {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--dsp-bg);
  color: var(--dsp-text);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif);
  font-size: 13px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.dsp-page *,
.dsp-page *::before,
.dsp-page *::after { box-sizing: border-box; }

body[data-ds-dark-theme] .dsp-page,
[data-ds-dark-theme] .dsp-page {
  --dsp-accent-soft: color-mix(in srgb, var(--dsp-accent) 16%, transparent);
  --dsp-accent-line: color-mix(in srgb, var(--dsp-accent) 34%, transparent);
  --dsp-ok-soft: color-mix(in srgb, var(--dsp-ok) 16%, transparent);
  --dsp-warn-soft: color-mix(in srgb, var(--dsp-warn) 18%, transparent);
  --dsp-danger-soft: color-mix(in srgb, var(--dsp-danger) 16%, transparent);
  --dsp-shadow-lg: 0 28px 72px -18px rgba(0, 0, 0, 0.66);
}

body[data-ds-dark-theme] .dsp-section,
body[data-ds-dark-theme] .dsp-stat-card,
[data-ds-dark-theme] .dsp-section,
[data-ds-dark-theme] .dsp-stat-card {
  background: color-mix(in srgb, var(--dsp-accent) 3%, var(--dsp-surface));
}

/* ---- 页头 ---- */
.dsp-header {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 84px;
  padding: 18px 28px;
  background: var(--dsp-surface);
  border-bottom: 1px solid var(--dsp-border);
}
.dsp-heading { display: flex; align-items: center; gap: 12px; min-width: 0; }
.dsp-heading-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  color: var(--dsp-accent);
  background: var(--dsp-accent-soft);
  border: 1px solid var(--dsp-accent-line);
}
.dsp-heading-text { min-width: 0; }
.dsp-title {
  margin: 0;
  font-size: 22px;
  line-height: 30px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--dsp-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsp-subtitle {
  margin: 2px 0 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsp-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsp-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex: none; flex-wrap: wrap; }

/* ---- 反馈条 ---- */
.dsp-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border: 1px solid var(--dsp-border);
  border-radius: var(--dsp-radius-md);
  background: var(--dsp-surface-2);
  color: var(--dsp-text-2);
  font-size: 12.5px;
  line-height: 1.5;
}
.dsp-banner[data-tone="ok"] {
  color: var(--dsp-ok);
  border-color: color-mix(in srgb, var(--dsp-ok) 32%, transparent);
  background: var(--dsp-ok-soft);
}
.dsp-banner[data-tone="error"] {
  color: var(--dsp-danger);
  border-color: color-mix(in srgb, var(--dsp-danger) 32%, transparent);
  background: var(--dsp-danger-soft);
}

/* ---- 主体：左栏 + 内容 ---- */
.dsp-body {
  flex: 1;
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  min-height: 0;
}
.dsp-rail {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 14px;
  background: var(--dsp-surface-3);
  border-right: 1px solid var(--dsp-border);
}
.dsp-rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--dsp-text-3);
}
.dsp-rail-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  border: 1px solid var(--dsp-border);
  background: var(--dsp-surface);
  color: var(--dsp-text-2);
  font-size: 10.5px;
  font-weight: 500;
  letter-spacing: 0;
}
.dsp-content {
  display: flex;
  flex-direction: column;
  gap: 24px;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 28px;
  background: var(--dsp-bg);
}

/* ---- 分区卡片 ---- */
.dsp-section {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 24px;
  border: 1px solid var(--dsp-border);
  border-radius: var(--dsp-radius-xl);
  background: var(--dsp-surface);
  box-shadow: var(--dsp-shadow-xs);
}
.dsp-section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.dsp-section-heading { min-width: 0; }
.dsp-section-title {
  margin: 0;
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  letter-spacing: -0.005em;
  color: var(--dsp-text);
}
.dsp-section-desc {
  margin: 4px 0 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsp-text-2);
}
.dsp-section-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex: none; flex-wrap: wrap; }

/* ---- 指标卡 ---- */
.dsp-stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.dsp-stat-card {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--dsp-border);
  border-radius: var(--dsp-radius-xl);
  background: var(--dsp-surface);
  box-shadow: var(--dsp-shadow-xs);
}
.dsp-stat-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  color: var(--dsp-accent);
  background: var(--dsp-accent-soft);
  border: 1px solid var(--dsp-accent-line);
}
.dsp-stat-body { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.dsp-stat-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; line-height: 16px; color: var(--dsp-text-2); }
.dsp-stat-value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 26px;
  line-height: 32px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--dsp-text);
  font-variant-numeric: tabular-nums;
}
.dsp-stat-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; line-height: 15px; color: var(--dsp-text-2); }

/* ---- 工具条与表单 ---- */
.dsp-toolbar { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 12px; }
.dsp-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsp-field :is(input, select, textarea) { width: 100%; }
.dsp-field > span,
.dsp-label { font-size: 12.5px; font-weight: 500; color: var(--dsp-text-2); }
.dsp-field-full { grid-column: 1 / -1; }
.dsp-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 16px; }
.dsp-select {
  height: var(--dsp-control-h);
  padding: 0 10px;
  border: 1px solid var(--dsp-border-2);
  border-radius: var(--dsp-radius-sm);
  background: var(--dsp-surface);
  color: var(--dsp-text);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.dsp-textarea {
  width: 100%;
  min-height: 84px;
  padding: 10px 12px;
  border: 1px solid var(--dsp-border-2);
  border-radius: var(--dsp-radius-md);
  background: var(--dsp-surface);
  color: var(--dsp-text);
  font: inherit;
  font-size: 13px;
  line-height: 1.65;
  resize: vertical;
}
.dsp-textarea::placeholder { color: var(--dsp-text-3); }
.dsp-textarea:disabled { opacity: 0.6; }
.dsp-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--dsp-text-2);
  cursor: pointer;
}
.dsp-check input { width: 15px; height: 15px; margin: 0; accent-color: var(--dsp-accent); }
.dsp-hint { margin: 0; font-size: 12px; line-height: 1.65; color: var(--dsp-text-2); }
.dsp-mono { font-family: var(--dsp-font-mono); }

/* ---- 列表 / 表格 ---- */
.dsp-list {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--dsp-border);
  border-radius: var(--dsp-radius-md);
  background: var(--dsp-surface);
}
.dsp-list-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  border-bottom: 1px solid var(--dsp-border);
  background: transparent;
  color: inherit;
  text-align: left;
}
.dsp-list-row:last-child { border-bottom: 0; }
.dsp-list-row:hover { background: var(--dsp-hover); }
.dsp-list-row[data-active="true"] { background: var(--dsp-accent-soft); }
.dsp-table-wrap {
  overflow: auto;
  border: 1px solid var(--dsp-border);
  border-radius: var(--dsp-radius-md);
  background: var(--dsp-surface);
}
.dsp-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 13px;
}
.dsp-table tr > :first-child {
  border-top-left-radius: var(--dsw-radius-sm, 8px);
  border-bottom-left-radius: var(--dsw-radius-sm, 8px);
}
.dsp-table tr > :last-child {
  border-top-right-radius: var(--dsw-radius-sm, 8px);
  border-bottom-right-radius: var(--dsw-radius-sm, 8px);
}
.dsp-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 10px 14px;
  text-align: left;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--dsp-text-2);
  background: var(--dsp-surface-2);
  border-bottom: 1px solid var(--dsp-border);
}
.dsp-table tbody td {
  padding: 11px 14px;
  vertical-align: top;
  border-bottom: 1px solid var(--dsp-border);
}
.dsp-table tbody tr:last-child td { border-bottom: 0; }
.dsp-table tbody tr:hover td { background: var(--dsp-hover); }

/* ---- 徽标 / 标签页 ---- */
.dsp-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--dsp-border);
  border-radius: 6px;
  background: var(--dsp-hover);
  color: var(--dsp-text-2);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}
.dsp-badge[data-tone="accent"] { color: var(--dsp-accent); background: var(--dsp-accent-soft); border-color: var(--dsp-accent-line); }
.dsp-badge[data-tone="ok"] { color: var(--dsp-ok); background: var(--dsp-ok-soft); border-color: color-mix(in srgb, var(--dsp-ok) 28%, transparent); }
.dsp-badge[data-tone="warn"] { color: var(--dsp-warn); background: var(--dsp-warn-soft); border-color: color-mix(in srgb, var(--dsp-warn) 30%, transparent); }
.dsp-badge[data-tone="danger"] { color: var(--dsp-danger); background: var(--dsp-danger-soft); border-color: color-mix(in srgb, var(--dsp-danger) 30%, transparent); }

.dsp-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--dsp-border);
  border-radius: var(--dsp-radius-md);
  background: var(--dsp-surface-2);
}
.dsp-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsp-text-2);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.dsp-tab:hover { color: var(--dsp-text); }
.dsp-tab[data-active="true"],
.dsp-tab[aria-selected="true"] {
  color: var(--dsp-accent);
  background: var(--dsp-surface);
  box-shadow: var(--dsp-shadow-xs);
}

/* ---- 空状态 ---- */
.dsp-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 48px 24px;
  text-align: center;
}
.dsp-empty-icon {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  margin-bottom: 4px;
  border-radius: var(--dsp-radius-xl);
  color: var(--dsp-accent);
  background: var(--dsp-accent-soft);
  border: 1px solid var(--dsp-accent-line);
}
.dsp-empty h2,
.dsp-empty h3 { margin: 4px 0 0; font-size: 15px; line-height: 22px; font-weight: 600; color: var(--dsp-text); }
.dsp-empty p { margin: 0; max-width: 420px; font-size: 12.5px; line-height: 1.7; color: var(--dsp-text-2); }

/* ---- 弹层 ---- */
.dsp-overlay {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--dsw-alias-bg-mask-3, rgba(15, 18, 25, 0.48));
}
.dsp-modal {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(560px, 100%);
  max-height: 100%;
  overflow: hidden;
  border: 1px solid var(--dsp-border);
  border-radius: var(--dsp-radius-xl);
  background: var(--dsp-surface);
  color: var(--dsp-text);
  box-shadow: var(--dsp-shadow-lg);
}
.dsp-modal-head {
  flex: none;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 24px;
  border-bottom: 1px solid var(--dsp-border);
}
.dsp-modal-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.dsp-modal-desc { margin: 4px 0 0; font-size: 12.5px; line-height: 18px; color: var(--dsp-text-2); }
.dsp-modal-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px 24px;
}
.dsp-modal-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 14px 24px;
  border-top: 1px solid var(--dsp-border);
  background: var(--dsp-surface-2);
}
.dsp-modal-close {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--dsp-radius-sm);
  background: transparent;
  color: var(--dsp-text-2);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.dsp-modal-close:hover { background: var(--dsp-hover); color: var(--dsp-text); }

@media (max-width: 1100px) {
  .dsp-stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 960px) {
  .dsp-body { grid-template-columns: 220px minmax(0, 1fr); }
  .dsp-content { padding: 18px; }
  .dsp-section { padding: 18px; }
}
@media (max-width: 820px) {
  .dsp-body { grid-template-columns: minmax(0, 1fr); }
  .dsp-rail {
    max-height: 210px;
    border-right: 0;
    border-bottom: 1px solid var(--dsp-border);
  }
  .dsp-header { min-height: 64px; padding: 14px 16px; }
  .dsp-title { font-size: 18px; line-height: 26px; }
  .dsp-content { padding: 16px; gap: 16px; }
  .dsp-section { padding: 16px; }
  .dsp-section-head { flex-direction: column; }
  .dsp-section-actions { width: 100%; justify-content: flex-start; }
  .dsp-form-grid { grid-template-columns: minmax(0, 1fr); }
  .dsp-stat-grid { grid-template-columns: minmax(0, 1fr); }
  .dsp-overlay { padding: 12px; }
  .dsp-modal-head { padding: 16px 18px; }
  .dsp-modal-body { padding: 16px 18px; }
  .dsp-modal-foot { padding: 12px 18px; }
}
`
