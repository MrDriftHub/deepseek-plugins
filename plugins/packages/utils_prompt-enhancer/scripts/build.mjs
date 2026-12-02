/**
 * Build the plugin with the plugins workspace's own `typescript` package: the
 * Host half is plain Node ESM emitted by tsc, and the browser half is tsc's
 * CommonJS output assembled into the Host's module-loader factory.
 *
 * The package reads nothing outside the plugins workspace: `react` and
 * `@deepseek-ai/schemastery` resolve from the DSH installation at runtime, and
 * every type it compiles against is declared under `shims/`.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
// The plugins workspace owns the compiler; a package-local copy is accepted too.
const workspaceRequire = createRequire(join(root, '../../package.json'))
const localRequire = createRequire(join(root, 'package.json'))
/** Find a TypeScript copy in a pnpm store while links are being rebuilt. */
function storedTypeScript(start) {
  for (let directory = start; ; directory = dirname(directory)) {
    const store = join(directory, 'node_modules/.pnpm')
    try {
      const entries = readdirSync(store).filter(name => name.startsWith('typescript@')).sort().reverse()
      for (const entry of entries) {
        const candidate = join(store, entry, 'node_modules/typescript/bin/tsc')
        if (existsSync(candidate)) return candidate
      }
    } catch {
      // No store at this level; keep walking up.
    }
    if (dirname(directory) === directory) return undefined
  }
}

const tscBin = (() => {
  for (const resolver of [workspaceRequire, localRequire]) {
    try {
      return resolver.resolve('typescript/bin/tsc')
    } catch {
      continue
    }
  }
  const stored = storedTypeScript(root)
  if (stored !== undefined) return stored
  throw new Error('typescript is not installed in the plugins workspace')
})()
const mode = process.argv[2]
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const clientOut = join(root, '.cache/client')
const clientEntry = 'client/index'

/** Run one tsc program and stop on its first failure. */
function tsc(project) {
  const args = [tscBin, '-p', project]
  if (mode === '--check') args.push('--noEmit')
  const child = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true })
  if (child.error) throw child.error
  if (child.status !== 0) process.exit(child.status ?? 1)
}

/** Every emitted module under the client output directory, keyed without extension. */
async function readModules(dir) {
  const modules = new Map()
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      for (const [id, code] of await readModules(path)) modules.set(id, code)
      continue
    }
    if (!entry.name.endsWith('.js')) continue
    const id = relative(clientOut, path).split(sep).join('/').replace(/\.js$/u, '')
    modules.set(id, await readFile(path, 'utf8'))
  }
  return modules
}

/** Assemble the tsc CommonJS modules into one `window.__ModuleLoader__` factory. */
async function bundleClient() {
  const modules = await readModules(clientOut)
  if (!modules.has(clientEntry)) throw new Error(`client entry ${clientEntry} was not emitted`)
  const toastCss = await readFile(new URL('../../../shared/client/toast.css', import.meta.url), 'utf8')
  modules.set('client/toast-css', `exports.toastCss = ${JSON.stringify(toastCss)}`)
  const defs = [...modules].map(([id, code]) => {
    // Route every module-local call through the bundle's resolver so the
    // artifact carries no relative `require("./x")` call a packaging check
    // would read as a file next to lib/client.js.
    const rewritten = code.replace(/\brequire\((["'])([^"']+)\1\)/gu, (_match, _quote, specifier) => `__req(${JSON.stringify(specifier)})`)
    return `__defs[${JSON.stringify(id)}] = function (module, exports, __req) {\n${rewritten}\n};`
  })
  const bundle = `window.__ModuleLoader__.load({ id: ${JSON.stringify(manifest.name)}, factory: (require) => {
"use strict";
var __defs = {};
var __cache = {};
${defs.join('\n')}
function __load(id) {
  if (__cache[id] !== undefined) return __cache[id].exports;
  var module = __cache[id] = { exports: {} };
  __defs[id](module, module.exports, function (specifier) { return __resolve(id, specifier) });
  return module.exports;
}
function __resolve(from, specifier) {
  if (specifier.charAt(0) !== '.') return require(specifier);
  var base = from.split('/');
  base.pop();
  var segments = (base.join('/') + '/' + specifier).split('/');
  var parts = [];
  for (var index = 0; index < segments.length; index++) {
    var segment = segments[index];
    if (segment === '' || segment === '.') continue;
    if (segment === '..') { parts.pop(); continue; }
    parts.push(segment);
  }
  var id = parts.join('/');
  if (__defs[id] === undefined && __defs[id + '/index'] !== undefined) id = id + '/index';
  if (__defs[id] === undefined) throw new Error(${JSON.stringify(manifest.name + ': unresolved client module ')} + id);
  return __load(id);
}
return __load(${JSON.stringify(clientEntry)});
} });
`
  await writeFile(join(root, 'lib/client.js'), bundle, 'utf8')
  console.log(`client bundle: ${bundle.length} bytes, ${modules.size} modules`)
}

tsc('tsconfig.host.json')
tsc('tsconfig.client.json')
if (mode !== '--check') {
  if (!existsSync(clientOut)) throw new Error('client output is missing')
  await bundleClient()
}
if (mode === '--test') {
  const child = spawnSync(process.execPath, ['--test', 'tests/prompt.spec.mjs', 'tests/enhance.spec.mjs', 'tests/routes.spec.mjs', 'tests/draft.spec.mjs', 'tests/bundle.spec.mjs'], {
    cwd: root, stdio: 'inherit', windowsHide: true,
  })
  if (child.error) throw child.error
  if (child.status !== 0) process.exit(child.status ?? 1)
}
