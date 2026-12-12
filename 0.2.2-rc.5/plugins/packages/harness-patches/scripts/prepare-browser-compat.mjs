import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { transform } from 'esbuild'

const sourceFile = process.argv[2]
if (!sourceFile) throw new Error('Pass the official Web entry bundle from the target image.')

const source = await readFile(sourceFile)
const digest = createHash('sha256').update(source).digest('hex')
if (digest !== '65411dabad4de33466b12643cf30376d3d41ea1b7ce10ce329e97c89992d308b') {
  throw new Error('The input does not match the tested Harness Web entry bundle.')
}

const { code } = await transform(source.toString('utf8'), {
  format: 'esm',
  target: 'chrome92',
  // The ARM64 Chromium 92 snapshot still gates this syntax behind a V8 flag.
  supported: { 'class-static-blocks': false },
  minifyWhitespace: true,
  legalComments: 'inline',
})

const output = new URL('../compat/', import.meta.url)
await mkdir(output, { recursive: true })
await writeFile(new URL('index-Ciz7DZxv.chrome92.js.gz', output), gzipSync(code, { level: 9 }))
