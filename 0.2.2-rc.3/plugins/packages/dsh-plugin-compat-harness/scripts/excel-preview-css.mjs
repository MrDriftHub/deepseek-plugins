import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { transform } from 'esbuild'

// Keep the installed release's FortuneSheet CSS and its license together.
// This build step never evaluates the Excel module or its embedded parser.
export async function excelPreviewCss() {
  const entry = import.meta.resolve('@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client')
  const source = await readFile(new URL('./client.excel.js', entry), 'utf8')
  if (createHash('sha256').update(source).digest('hex') !== 'cc056df58a14801fbd8b988a8b30bffb9307759c2c6864f151833ab3696c4fb1') {
    throw new Error('Excel chunk differs from the tested Harness release. Verify its preview scope and styles.')
  }
  const license = source.match(/^\/\/ MIT License\n[\s\S]*?^\/\/ SOFTWARE\.$/m)?.[0]
  const css = source.match(/var index_css_default=`([^`\\]+)`;/)?.[1]
  if (!license || !css || !source.includes('const scopedStyles=`@scope ([data-excel-preview]) { ${index_css_default} }`')) {
    throw new Error('Expected the scoped FortuneSheet stylesheet and MIT license in client.excel.js')
  }
  // Flatten nesting at build time. :where() preserves the original selector
  // specificity, including when the host overrides read-only workbook controls.
  const root = ':where([data-excel-preview])'
  const { code, warnings } = await transform(root + '{' + css + '}', {
    loader: 'css', target: 'chrome92', supported: { nesting: false }, minifyWhitespace: true,
  })
  if (warnings.length) throw new Error(warnings.map(warning => warning.text).join('\n'))
  return '/*!\n' + license.replace(/^\/\/ ?/gm, '') + '\n*/\n' + code
}
