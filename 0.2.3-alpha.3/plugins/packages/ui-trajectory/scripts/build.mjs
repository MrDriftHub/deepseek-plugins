/**
 * Build the independent trajectory bundle with the plugins workspace toolchain.
 *
 * Host and Client faces compile with the workspace TypeScript, the browser
 * artifact is bundled by rolldown into a CommonJS factory on the DSH module
 * loader, CSS Modules are inlined with lightningcss, and each lazy Shiki grammar
 * becomes its own closed loader chunk. No harness source or node_modules is read.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const plugins = resolve(root, '../..')
const require = createRequire(join(plugins, 'package.json'))
const ts = require('typescript')
const { build: esbuild } = require('esbuild')
const { build: rolldownBuild, rolldown } = await import('rolldown')
const lightning = require('lightningcss')
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
assert.equal((await readFile(join(root, 'version'), 'utf8')).trim(), manifest.version)
const mode = process.argv[2]
assert.ok(mode === undefined || ['--check', '--test', '--test-host'].includes(mode), 'Unknown trajectory build option')

function compile(checkOnly) {
  for (const face of ['host', 'client']) {
    const args = [require.resolve('typescript/bin/tsc'), '-p', join(root, `tsconfig.${face}.json`)]
    if (checkOnly) args.push('--noEmit')
    const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
}

const baseline = new Set([
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  'zod', '@tanstack/react-virtual', '@deepseek-ai/dsh-client-store', '@deepseek-ai/dsh-client-ui-slots',
])
const inlinedPackages = new Map()
const grammarChunks = new Map()

function recordPackage(file) {
  for (let dir = dirname(file); dirname(dir) !== dir; dir = dirname(dir)) {
    const metadata = join(dir, 'package.json')
    if (!existsSync(metadata)) continue
    const pkg = JSON.parse(readFileSync(metadata, 'utf8'))
    if (typeof pkg.name === 'string' && !pkg.name.startsWith('dsh-plugin-')) inlinedPackages.set(pkg.name, { pkg, dir })
    return
  }
}

function resolveDependency(source) {
  return require.resolve(source, { paths: [plugins] })
}

function buildResolution() {
  return {
    name: 'trajectory-build-dependencies',
    async resolveId(source, importer, options) {
      if (baseline.has(source)) return { id: source, external: true }
      if (source === 'katex/dist/katex.min.css') return '\0trajectory-katex-css'
      if (options?.kind === 'dynamic-import' && source.startsWith('@shikijs/langs/')) {
        const fileName = `client.grammar.${source.slice('@shikijs/langs/'.length)}.js`
        grammarChunks.set(fileName, resolveDependency(source))
        return { id: `./${fileName}`, external: true }
      }
      if (source === '@deepseek-ai/dsh-client-ui-primitives' || /@deepseek-ai\/dsh-client-ui-[^/]+\/client(?:$|\/)/u.test(source)) {
        throw new Error(`Trajectory must not import a feature Client module: ${source}`)
      }
      if (importer === undefined || source.startsWith('.') || source.startsWith('\0') || source.includes(':') || source.startsWith('/')) return null
      if (!importer.startsWith(root)) return null
      const found = await this.resolve(source, join(plugins, 'package.json'), { skipSelf: true })
      if (found === null) throw new Error(`Unresolved build dependency: ${source}`)
      recordPackage(found.id)
      return found
    },
    async load(id) {
      if (id !== '\0trajectory-katex-css') return null
      const cssFile = resolveDependency('katex/dist/katex.min.css')
      recordPackage(cssFile)
      const css = (await readFile(cssFile, 'utf8')).replace(/url\(([^)]+)\)/gu, (_match, raw) => {
        const name = raw.replace(/^['"]|['"]$/gu, '')
        const font = join(dirname(cssFile), name)
        const type = font.endsWith('.woff2') ? 'font/woff2' : font.endsWith('.woff') ? 'font/woff' : 'font/ttf'
        return `url(data:${type};base64,${readFileSync(font).toString('base64')})`
      })
      const idValue = `${manifest.name}/katex`
      return `if(typeof document!=="undefined"&&!document.querySelector('style[data-plugin-css='+JSON.stringify(${JSON.stringify(idValue)})+']')){const s=document.createElement('style');s.dataset.plugin=${JSON.stringify(manifest.name)};s.dataset.pluginCss=${JSON.stringify(idValue)};s.textContent=${JSON.stringify(css)};document.head.appendChild(s)};`
    },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue
        for (const name of [...item.imports, ...item.dynamicImports]) {
          if (!(name in bundle) && !baseline.has(name) && !grammarChunks.has(name.replace(/^\.\//u, ''))) throw new Error(`Unshipped runtime import: ${name}`)
        }
        const sibling = /\brequire\(["']\.\/client\./u.exec(item.code)
        if (sibling !== null) throw new Error(`Synchronous chunk import in ${item.fileName}`)
        item.code = item.code.replace(
          /Promise\.resolve\(\)\.then\(\(\)\s*=>\s*(?:\/\*[^]*?\*\/\s*)?__toESM\(require\((['"])(\.\/client\.grammar\.[^'"]+)\1\),\s*1\)\)/gu,
          (_match, _quote, file) => `require.async(${JSON.stringify(file)})`,
        )
        for (const file of Object.keys(item.modules ?? {})) if (file.includes('node_modules')) recordPackage(file)
      }
    },
  }
}

function namespacedCss() {
  return {
    name: 'trajectory-css-modules',
    resolveId(source, importer) {
      if (!source.endsWith('.module.css') || importer === undefined) return null
      let file = resolve(dirname(importer), source)
      if (!existsSync(file)) file = file.replace(`${sep}lib${sep}types${sep}`, `${sep}src${sep}`)
      return `\0dsh-css:${relative(root, file).split(sep).join('/')}.mjs`
    },
    async load(id) {
      if (!id.startsWith('\0dsh-css:')) return null
      const file = resolve(root, id.slice('\0dsh-css:'.length, -'.mjs'.length))
      const result = lightning.transform({ filename: file, code: await readFile(file), cssModules: { pattern: 'trajectory_[hash]_[local]' }, minify: true })
      const classes = Object.fromEntries(Object.entries(result.exports ?? {})
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, value]) => [key, value.name]))
      const key = `${manifest.name}/${relative(root, file).replaceAll('\\', '/')}`
      return `if(typeof document!=="undefined"&&!document.querySelector('style[data-plugin-css='+JSON.stringify(${JSON.stringify(key)})+']')){const s=document.createElement('style');s.dataset.plugin=${JSON.stringify(manifest.name)};s.dataset.pluginCss=${JSON.stringify(key)};s.textContent=${JSON.stringify(result.code.toString())};document.head.appendChild(s)};export default ${JSON.stringify(classes)};`
    },
  }
}

const loaderBanner = `window.__ModuleLoader__.load({id:${JSON.stringify(manifest.name)},factory:(require)=>{var module={exports:{}};var exports=module.exports;`
const loaderFooter = 'return module.exports;}});'

/** Give each lazy grammar a closed factory so the Host loader never needs a synchronous sibling import. */
async function buildGrammars() {
  const jobs = [...grammarChunks]
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, async () => {
    while (cursor < jobs.length) {
      const [fileName, entry] = jobs[cursor++]
      recordPackage(entry)
      const handle = await rolldown({ input: entry, platform: 'browser' })
      try {
        await handle.write({
          dir: join(root, 'lib'), format: 'cjs', exports: 'named', codeSplitting: false,
          entryFileNames: fileName, sourcemap: true,
          banner: `window.__ModuleLoader__.load({id:${JSON.stringify(manifest.name)},chunk:${JSON.stringify(fileName)},factory:(require)=>{var module={exports:{}};var exports=module.exports;`,
          footer: 'return module.exports;}});',
        })
      } finally { await handle.close() }
      const code = await readFile(join(root, 'lib', fileName), 'utf8')
      assert.ok(!/\brequire\(["']\./u.test(code), `Grammar ${fileName} has a sibling import`)
      assert.ok(/exports\.default\s*=/u.test(code), `Grammar ${fileName} does not export the default grammar array`)
    }
  }))
}

async function notices() {
  const entries = []
  for (const [name, { pkg, dir }] of [...inlinedPackages].sort(([a], [b]) => a.localeCompare(b))) {
    const files = (await readdir(dir)).filter(file => /^(?:licen[cs]e|copying|notice)(?:\.|$)/iu.test(file))
    const texts = await Promise.all(files.map(async file => `${file}\n${await readFile(join(dir, file), 'utf8')}`))
    entries.push(`${name}@${pkg.version}\nLicense: ${typeof pkg.license === 'string' ? pkg.license : JSON.stringify(pkg.license)}\n${texts.join('\n')}`)
  }
  await writeFile(join(root, 'lib/THIRD_PARTY_NOTICES.txt'), entries.join('\n\n====================\n\n') + '\n')
}

async function bundle() {
  compile(false)
  await mkdir(join(root, 'lib'), { recursive: true })
  for (const name of await readdir(join(root, 'lib'))) {
    if (/^client(?:\..+)?\.js(?:\.map)?$/u.test(name) || name === 'index.mjs') await rm(join(root, 'lib', name))
  }
  await rolldownBuild({
    input: join(root, 'lib/types/client/index.js'),
    platform: 'browser',
    external: [...baseline],
    plugins: [buildResolution(), namespacedCss()],
    output: {
      dir: join(root, 'lib'), format: 'cjs', exports: 'named', codeSplitting: false,
      entryFileNames: 'client.js', sourcemap: true, banner: loaderBanner, footer: loaderFooter,
    },
  })
  await buildGrammars()
  await esbuild({
    entryPoints: [join(root, 'lib/types/index.js')],
    outfile: join(root, 'lib/index.js'),
    bundle: true, format: 'esm', platform: 'node', target: 'es2024',
    packages: 'external', legalComments: 'eof',
  })
  for (const name of ['typert.host.js', 'typert.remote-client.js']) {
    await writeFile(join(root, 'lib', name), await readFile(join(root, 'src', name)))
  }
  await notices()
  const artifacts = (await readdir(join(root, 'lib'))).filter(name => /(?:^client.*\.js$|^index\.js$|^typert.*\.js$)/u.test(name))
  const hashes = Object.fromEntries(await Promise.all(artifacts.map(async name => [name, createHash('sha256').update(await readFile(join(root, 'lib', name))).digest('hex')])))
  await writeFile(join(root, 'lib/build-manifest.json'), JSON.stringify({ package: manifest.name, version: manifest.version, artifacts: hashes }, null, 2) + '\n')
  console.log(`Built ${manifest.name}: ${artifacts.length} JavaScript artifacts with closed runtime imports.`)
}

if (mode === '--check') {
  compile(true)
  console.log('Trajectory Host and Client type checks passed.')
} else await bundle()
