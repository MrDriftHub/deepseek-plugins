/** Stage the login decoration and standalone page stylesheet. */
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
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

const [pageCss, toastCss] = await Promise.all([
  readFile(new URL('../public/auth.css', import.meta.url), 'utf8'),
  readFile(new URL('../../../shared/client/toast.css', import.meta.url), 'utf8'),
])
await writeFile(new URL('../lib/auth.css', import.meta.url), `${pageCss}\n${toastCss}`)
