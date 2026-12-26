import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { excelPreviewCss } from './excel-preview-css.mjs'

await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['src/style-compat/index.js'],
  outfile: 'lib/style-compat.js',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome92',
  define: { __EXCEL_PREVIEW_CSS__: JSON.stringify(await excelPreviewCss()) },
  write: !process.argv.includes('--check'),
})
