// Chromium 92 discards the entire @scope block in the native Excel renderer.
// Keep the host module, workbook parser, formulas and file access unchanged.
export function installExcelPreviewStyles(window, document, css) {
  if (!/\b(?:HeadlessChrome|Chrome|Chromium)\/92\./.test(window.navigator.userAgent)) return
  if (document.head.querySelector('style[data-dsh-excel-preview]')) return
  const style = document.createElement('style')
  style.setAttribute('data-dsh-excel-preview', '')
  style.textContent = css
  document.head.appendChild(style)
}
