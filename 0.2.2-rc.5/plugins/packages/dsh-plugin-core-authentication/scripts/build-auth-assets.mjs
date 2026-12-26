import { build } from 'esbuild'
/** Stage the login decoration and standalone page stylesheet. */
import { copyFile, mkdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('../src/auth-whale/', import.meta.url))
const output = process.argv[2] === undefined
  ? fileURLToPath(new URL('../lib/auth-whale/', import.meta.url))
  : resolve(process.argv[2])
const files = ['renderer.js', 'code-fill.js', 'artwork.js', 'atlas.webp', 'LICENSE']
await mkdir(output, { recursive: true })
for (const name of files) {
  const file = join(source, name)
  if (!(await stat(file)).isFile()) throw new Error(`Vendored whale asset is missing: ${name}`)
  await copyFile(file, join(output, name))
}
console.log(`Staged ${files.length} login decoration files.`)

await copyFile(new URL('../public/auth.css', import.meta.url), new URL('../lib/auth.css', import.meta.url))

await build({
  entryPoints: [fileURLToPath(new URL('../src/client/standalone/index.js', import.meta.url))],
  outfile: fileURLToPath(new URL('../lib/auth.js', import.meta.url)),
  bundle: true, format: 'iife', platform: 'browser', target: ['chrome92', 'safari14'],
  external: ['/auth/whale/*'],
})
