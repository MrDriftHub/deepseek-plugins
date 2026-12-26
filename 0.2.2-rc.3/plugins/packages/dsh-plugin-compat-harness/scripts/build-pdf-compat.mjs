import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build, transform } from 'esbuild'
import ts from 'typescript'

// Compile the distributed client chunk, including its inline module Worker.
// Keep PDF.js, the viewer, font data, codecs and notices from the same release.
const chunk = new URL('./client.pdf.js', import.meta.resolve('@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'))
const source = await readFile(chunk, 'utf8')
if (createHash('sha256').update(source).digest('hex') !== 'ebf8fd487c87c3ddc3a1e9aef78fb8dc3feb736afa6b8cab33a61ce34aa2bfd6') {
  throw new Error('PDF chunk differs from the tested Harness release. Verify the target Web image.')
}
const start = source.indexOf('window.__ModuleLoader__.load(')
const tree = ts.createSourceFile('client.pdf.js', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
const workers = []
function findWorker(node) {
  if (ts.isVariableDeclaration(node) && node.name.text === '_dsh_pdf_worker_default') workers.push(node.initializer)
  else ts.forEachChild(node, findWorker)
}
findWorker(tree)
const [worker] = workers
if (start < 0 || workers.length !== 1 || !worker || !ts.isStringLiteral(worker) || !worker.text.includes('WorkerMessageHandler')) {
  throw new Error('Expected a PDF preview chunk with one embedded PDF.js worker')
}

const target = { target: 'chrome92', supported: { 'class-static-blocks': false } }
const features = [
  'array.at', 'string.at-alternative', 'typed-array.at', 'promise.with-resolvers', 'promise.try', 'object.has-own',
  'array.to-spliced', 'array.to-reversed', 'array-buffer.transfer-to-fixed-length', 'math.sum-precise',
  'map.get-or-insert', 'map.get-or-insert-computed', 'weak-map.get-or-insert', 'weak-map.get-or-insert-computed',
  'uint8-array.to-hex', 'uint8-array.to-base64', 'uint8-array.from-base64', 'set.intersection.v2',
  'iterator.constructor', 'iterator.take', 'iterator.to-array', 'iterator.map', 'iterator.filter', 'iterator.from',
]
const license = await readFile(new URL('./LICENSE', import.meta.resolve('core-js/package.json')), 'utf8')
async function compile(input, format) {
  const imports = features.map(feature => 'import "core-js/modules/es.' + feature + '.js"')
  if (format === 'esm') imports.push('import "core-js/modules/web.structured-clone.js"')
  const apis = await build({
    ...target, stdin: { contents: imports.join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
    bundle: true, write: false, minify: true,
  })
  const { code } = await transform(input, { ...target, format, minifyWhitespace: true, legalComments: 'inline' })
  return '/*! core-js\n' + license + '\n*/\n' + apis.outputFiles[0].text + code
}

const workerSource = await compile(worker.text, 'esm')
const client = source.slice(start, worker.getStart(tree)) + JSON.stringify(workerSource) + source.slice(worker.end)
const compatible = source.slice(0, start) + await compile(client, 'iife')
if (!process.argv.includes('--check')) {
  const output = new URL('../lib/client.pdf.chrome92.js.gz', import.meta.url)
  await mkdir(new URL('./', output), { recursive: true })
  await writeFile(output, gzipSync(compatible))
}
