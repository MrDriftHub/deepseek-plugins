/**
 * Build the Models plugin with the plugins workspace toolchain.
 *
 * Host entries are bundled as ESM with packages external; the browser artifacts
 * are bundled from installed `@deepseek-ai/*` packages, keeping loader-provided
 * client modules external. No harness source or toolchain is read.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const plugins = resolve(root, '../..')
const require = createRequire(join(plugins, 'package.json'))
const ts = require('typescript')
const { build } = require('esbuild')
const lightning = require('lightningcss')
const checkOnly = process.argv.includes('--check')

const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if ((await readFile(join(root, 'version'), 'utf8')).trim() !== manifest.version) throw new Error('Model plugin version mismatch')

function configFile(file) {
  const result = ts.readConfigFile(file, ts.sys.readFile)
  if (result.error) throw new Error(ts.flattenDiagnosticMessageText(result.error.messageText, '\n'))
  return ts.parseJsonConfigFileContent(result.config, ts.sys, dirname(file))
}

/**
 * Map every installed official `@deepseek-ai/*` package export to its shipped
 * declaration file. The installed peers are the workspace's published-surface
 * toolchain.
 */
async function declarationPaths() {
  const paths = {}
  const base = join(plugins, 'node_modules/@deepseek-ai')
  for (const entry of await readdir(base, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const pkgRoot = join(base, entry.name)
    try {
      const pkg = JSON.parse(await readFile(join(pkgRoot, 'package.json'), 'utf8'))
      for (const [key, definition] of Object.entries(pkg.exports ?? {})) {
        if (key.includes('*')) continue
        const types = typeof definition === 'object' ? definition.types : undefined
        if (typeof types !== 'string') continue
        const target = resolve(pkgRoot, types)
        if (!existsSync(target)) continue
        paths[pkg.name + (key === '.' ? '' : key.slice(1))] = [target]
      }
    } catch { /* package without readable exports */ }
  }
  return paths
}

const declaration = await declarationPaths()
const sources = ts.sys.readDirectory(join(root, 'src'), ['.ts', '.tsx'], undefined, ['**/*'])
const options = {
  target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true, skipLibCheck: true, jsx: ts.JsxEmit.ReactJSX,
  lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.esnext.disposable.d.ts'],
  paths: declaration, types: ['node', 'react', 'react-dom'],
  typeRoots: [join(plugins, 'node_modules/@types')],
  rootDir: join(root, 'src'), outDir: join(root, 'lib/types'), declaration: true, emitDeclarationOnly: true,
  allowImportingTsExtensions: true, noEmit: checkOnly,
}
const program = ts.createProgram(sources, options)
const diagnostics = ts.getPreEmitDiagnostics(program)
if (diagnostics.length) {
  process.stderr.write(ts.formatDiagnosticsWithColorAndContext(diagnostics, { getCurrentDirectory: () => root, getCanonicalFileName: x => x, getNewLine: () => '\n' }))
  process.exit(1)
}
if (checkOnly) { console.log('Models Host and Client type checks passed.'); process.exit(0) }
await rm(join(root, 'lib'), { recursive: true, force: true })
if (program.emit().emitSkipped) throw new Error('Model declarations were not emitted')

await mkdir(join(root, 'lib'), { recursive: true })
const hostEntries = ['index', 'controller', 'types', 'global-model-settings', 'native-models']
await build({
  entryPoints: Object.fromEntries(hostEntries.map(name => [
    name, name === 'index' ? join(root, 'src/index.ts')
      : join(root, 'src/server', ['types', 'controller'].includes(name) ? 'configuration' : '', name + '.ts'),
  ])),
  outdir: join(root, 'lib'), bundle: true, format: 'esm', platform: 'node', target: 'node24',
  packages: 'external', external: ['./global-model-settings.js', './native-models.js'], legalComments: 'eof',
})

const loaderModules = new Set()
for (const entry of await readdir(join(plugins, 'node_modules/@deepseek-ai'), { withFileTypes: true })) {
  if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
  try {
    const pkg = JSON.parse(await readFile(join(plugins, 'node_modules/@deepseek-ai', entry.name, 'package.json'), 'utf8'))
    if (pkg.dsh?.client) loaderModules.add(pkg.name)
  } catch { /* ignore */ }
}
const externals = ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', '@deepseek-ai/cordis', ...loaderModules]

const cssPlugin = {
  name: 'models-css-modules',
  setup(b) {
    b.onResolve({ filter: /\.css\?inline$/ }, args => ({
      path: resolve(args.resolveDir, args.path.slice(0, -'?inline'.length)),
      namespace: 'inline-css',
    }))
    b.onLoad({ filter: /.*/, namespace: 'inline-css' }, async args => {
      const { code } = lightning.transform({ filename: args.path, code: await readFile(args.path), minify: true })
      return { loader: 'text', contents: code.toString() }
    })
    b.onLoad({ filter: /\.css$/ }, async args => {
      const result = lightning.transform({ filename: args.path, code: await readFile(args.path), minify: true, cssModules: args.path.endsWith('.module.css') })
      const classes = Object.fromEntries(Object.entries(result.exports ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => [key, value.name]))
      const id = manifest.name + '/' + createHash('sha256').update(args.path.slice(root.length)).digest('hex').slice(0, 12)
      return {
        loader: 'js',
        contents: 'const id=' + JSON.stringify(id) + ';if(typeof document!=="undefined"&&!document.querySelector("style[data-model-css="+JSON.stringify(id)+"]")){const style=document.createElement("style");style.nonce=document.querySelector("meta[name=dsh-style-nonce]")?.content||"";style.dataset.modelCss=id;style.textContent=' + JSON.stringify(result.code.toString()) + ';document.head.append(style)};export default ' + JSON.stringify(classes),
      }
    })
  },
}

const common = { bundle: true, platform: 'browser', target: 'es2022', jsx: 'automatic', minify: true, legalComments: 'eof', metafile: true, plugins: [cssPlugin], define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' }, external: externals }
const form = await build({ ...common, entryPoints: [join(root, 'src/client/forms/configuration-form.tsx')], outfile: join(root, 'lib/configuration-form.js'), format: 'esm' })
const client = await build({ ...common, entryPoints: [join(root, 'src/client/index.ts')], format: 'cjs', write: false })
await writeFile(join(root, 'lib/client.js'), 'window.__ModuleLoader__.load({id:' + JSON.stringify(manifest.name) + ',factory(require){const module={exports:{}};const exports=module.exports;' + client.outputFiles[0].text + '\nreturn module.exports;}});\n')

const notices = new Map()
for (const file of [...Object.keys(form.metafile.inputs), ...Object.keys(client.metafile.inputs)]) {
  if (file.startsWith('<') || file.startsWith('\0')) continue
  for (let directory = dirname(resolve(file)); dirname(directory) !== directory; directory = dirname(directory)) {
    const metadata = join(directory, 'package.json')
    if (!existsSync(metadata)) continue
    const pkg = JSON.parse(await readFile(metadata, 'utf8'))
    if (pkg.name === manifest.name || directory === plugins) break
    const id = pkg.name + '@' + pkg.version
    if (!notices.has(id)) {
      let license = ''
      for (const name of ['LICENSE', 'LICENSE.txt', 'LICENSE.md', 'license', 'license.txt', 'COPYING']) {
        try { license = await readFile(join(directory, name), 'utf8'); break } catch (error) { if (error.code !== 'ENOENT') throw error }
      }
      notices.set(id, id + '\n' + (typeof pkg.license === 'string' ? pkg.license : '') + '\n' + license)
    }
    break
  }
}
await writeFile(join(root, 'lib/THIRD_PARTY_NOTICES.txt'), [...notices].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, notice]) => notice).join('\n\n-----\n\n'))
const files = (await readdir(join(root, 'lib'))).filter(name => name.endsWith('.js')).sort()
const hashes = {}
for (const name of files) hashes[name] = createHash('sha256').update(await readFile(join(root, 'lib', name))).digest('hex')
await writeFile(join(root, 'lib/build-manifest.json'), JSON.stringify({ name: manifest.name, version: manifest.version, files: hashes }, null, 2) + '\n')
console.log('Built ' + manifest.name + ': Models page, Models form, and ' + hostEntries.length + ' Host exports.')
