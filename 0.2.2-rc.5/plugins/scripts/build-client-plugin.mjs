/**
 * Build a plugin's browser half with the plugins workspace's own toolchain.
 *
 * The artifact is a single `lib/client.js` that registers a CommonJS factory on
 * `window.__ModuleLoader__`. React and the official `@deepseek-ai/*` client
 * modules stay external because the DSH web shell supplies them through the
 * loader's `require`; every other dependency is bundled.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = process.cwd()
const pluginsRoot = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(join(pluginsRoot, 'package.json'))
const ts = require('typescript')
const mode = process.argv[2]

const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const tsconfig = join(root, 'tsconfig.client.json')
const outfile = join(root, 'lib/client.js')

const externals = ['react', 'react/*', 'react-dom', 'react-dom/*', '@deepseek-ai/*']

function readConfig(file) {
  const loaded = ts.readConfigFile(file, ts.sys.readFile)
  if (loaded.error) throw new Error(ts.flattenDiagnosticMessageText(loaded.error.messageText, '\n'))
  return ts.parseJsonConfigFileContent(loaded.config, ts.sys, dirname(file))
}

function check() {
  const config = readConfig(tsconfig)
  const program = ts.createProgram(config.fileNames, config.options)
  const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)]
  if (!diagnostics.length) return
  throw new Error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => root,
    getCanonicalFileName: file => file,
    getNewLine: () => '\n',
  }))
}

/** Inline a stylesheet as a runtime `<style>` injection, or as text for `?inline`. */
const cssPlugin = {
  name: 'css-inline',
  setup(build) {
    build.onResolve({ filter: /\.css\?inline$/ }, args => ({
      path: resolve(args.resolveDir, args.path.replace(/\?inline$/, '')),
      namespace: 'inline-css',
    }))
    build.onLoad({ filter: /.*/, namespace: 'inline-css' }, async args => ({
      loader: 'js',
      contents: `export default ${JSON.stringify(await readFile(args.path, 'utf8'))}\n`,
    }))
    build.onResolve({ filter: /\.css$/ }, args => ({ path: resolve(args.resolveDir, args.path) }))
    build.onLoad({ filter: /\.css$/ }, async args => {
      const css = await readFile(args.path, 'utf8')
      return {
        loader: 'js',
        contents: `const css = ${JSON.stringify(css)}
const element = document.createElement('style')
element.textContent = css
document.head.appendChild(element)
export default css
`,
      }
    })
  },
}

async function bundle() {
  const { build } = await import(pathToFileURL(require.resolve('esbuild')).href)
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['src/client/index.ts'],
    outfile: 'lib/client.js',
    bundle: true,
    write: false,
    platform: 'browser',
    target: 'es2022',
    format: 'cjs',
    jsx: 'automatic',
    loader: { '.svg': 'dataurl' },
    sourcemap: false,
    legalComments: 'none',
    external: externals,
    metafile: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [cssPlugin],
    logLevel: 'silent',
  })
  const code = result.outputFiles.find(file => file.path.endsWith('.js'))?.text
  if (!code) throw new Error('esbuild produced no JavaScript output')
  if (Object.keys(result.metafile.inputs).some(input => /(?:^|\/)node_modules\/(?:react|react-dom)\//.test(input))) {
    throw new Error('The browser plugin must use the host React runtime.')
  }
  // Keep esbuild's output byte-for-byte inside the factory. Indentation can change multiline literals.
  const client = `window.__ModuleLoader__.load({
\tid: ${JSON.stringify(manifest.name)},
\tfactory: (require) => {
\t\tvar module = { exports: {} };
\t\tvar exports = module.exports;
${code}
\t\treturn module.exports;
\t},
});
`
  await mkdir(dirname(outfile), { recursive: true })
  await writeFile(outfile, client, 'utf8')
  const imports = [...client.matchAll(/\brequire\(["']([^"']+)["']\)/g)].map(match => match[1])
  const allowed = name => /^react(?:\/|$)/.test(name) || /^react-dom(?:\/|$)/.test(name) || name.startsWith('@deepseek-ai/')
  const unexpected = imports.filter(name => !allowed(name))
  if (unexpected.length) throw new Error(`Unexpected browser import: ${unexpected.join(', ')}`)
  console.log(`client bundle: ${client.length} bytes`)
}

async function test() {
  const temporary = join(root, '.cache/client/tmp')
  await mkdir(temporary, { recursive: true })
  process.env.TEMP = temporary
  process.env.TMP = temporary
  const { startVitest } = await import(pathToFileURL(require.resolve('vitest/node')).href)
  const context = await startVitest('test', [], { root, config: false, watch: false }, {
    cacheDir: join(root, '.cache/client/vite'),
    esbuild: { jsx: 'automatic' },
    oxc: { jsx: { runtime: 'automatic' } },
    plugins: [{
      name: 'client-css-inline',
      enforce: 'pre',
      resolveId(id, importer) {
        if (!id.endsWith('.css?inline')) return null
        const file = id.slice(0, -'?inline'.length)
        return (file.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(file)) ? id : resolve(dirname(importer ?? root), file) + '?inline'
      },
      async load(id) {
        if (!id.endsWith('.css?inline')) return null
        return `export default ${JSON.stringify(await readFile(id.slice(0, -'?inline'.length), 'utf8'))}`
      },
    }],
    resolve: {
      alias: [
        { find: /^react$/, replacement: require.resolve('react') },
        { find: /^react\/(.*)$/, replacement: resolve(dirname(require.resolve('react')), '$1') },
        { find: /^react-dom$/, replacement: require.resolve('react-dom') },
        { find: /^react-dom\/(.*)$/, replacement: resolve(dirname(require.resolve('react-dom')), '$1') },
      ],
    },
    test: {
      environment: 'jsdom',
      maxWorkers: 1,
      testTimeout: 10_000,
      cache: false,
      include: ['tests/client/**/*.spec.{ts,tsx}'],
      setupFiles: [
        fileURLToPath(new URL('./client-test-setup.ts', import.meta.url)),
        ...(existsSync(join(root, 'tests/client/setup.ts')) ? ['tests/client/setup.ts'] : []),
      ],
    },
  })
  if (!context) throw new Error('Client tests did not start')
  let failed
  try {
    failed = context.state.getUnhandledErrors().length > 0 ||
      context.state.getTestModules().some(module => module.state() === 'failed') ||
      context.state.getFiles().length === 0
  } finally {
    await context.close()
  }
  if (failed) throw new Error('Client tests failed')
}

check()
if (mode === '--test') await test()
else if (mode !== '--check') await bundle()
