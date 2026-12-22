import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['src/style-compat/index.js'],
  outfile: 'lib/style-compat.js',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome92',
  write: !process.argv.includes('--check'),
})
