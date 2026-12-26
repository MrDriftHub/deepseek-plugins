import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { transform } from 'esbuild'

// Use the distributed lazy chunk so its loader id, xterm and styles stay together.
const entry = import.meta.resolve('@deepseek-ai/dsh-client-ui-sidebar-terminal/client')
const source = await readFile(new URL('./client.terminal.js', entry))
if (createHash('sha256').update(source).digest('hex') !== 'a02da289aee28bcf34fe04454e37461809d84927e0a307ddbbfbc2e5602a01f4') {
  throw new Error('Terminal chunk differs from the tested Harness release. Verify the target Web image.')
}
const { code } = await transform(source, {
  format: 'iife',
  target: 'chrome92',
  // The Chromium 92 ARM64 build fails to parse xterm's static initialization blocks.
  supported: { 'class-static-blocks': false },
  minifyWhitespace: true,
  legalComments: 'inline',
})
if (!process.argv.includes('--check')) {
  const output = new URL('../lib/client.terminal.chrome92.js.gz', import.meta.url)
  await mkdir(new URL('./', output), { recursive: true })
  await writeFile(output, gzipSync(code, { level: 9 }))
}
