// Build-time only. Select archives in deployment order, then install the Web Profile with the official CLI.
import { ok } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { composeEntries, initProfile, loadProfileDirectory } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'

const read = path => readFileSync(path, 'utf8')
const archives = dir => readdirSync(dir).filter(f => f.endsWith('.tgz')).sort()
const anchor = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh/package.json'))

function manifest(file) {
  ok(lstatSync(file).isFile(), 'Expected a regular archive: ' + file)
  const pkg = JSON.parse(execFileSync('tar', ['-xOzf', file, 'package/package.json']))
  ok(typeof pkg.name === 'string' && /^dsh-plugin-[a-z0-9_-]+$/.test(pkg.name) && pkg.dsh?.bundle?.patch,
    'Invalid DSH plugin: ' + file)
  return pkg
}

function sourceDirectory(location) {
  const remote = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/tree\/([\w.-]+)\/(.+)$/.exec(location)
  if (remote) {
    const [, repo, ref, path] = remote
    const dir = mkdtempSync('/tmp/plugin-source-')
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    const secret = '/run/secrets/plugin_token'
    if (existsSync(secret)) Object.assign(env, {
      GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
      GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + Buffer.from('x-access-token:' + read(secret).trim()).toString('base64'),
    })
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { env, encoding: 'utf8' })
    git('init', '-q')
    git('remote', 'add', 'origin', 'https://github.com/' + repo + '.git')
    git('fetch', '--depth=1', '--filter=blob:none', '--no-tags', '--', 'origin', ref)
    console.log(repo, git('rev-parse', 'FETCH_HEAD').trim())
    const directory = decodeURIComponent(path).replace(/\/$/, '')
    ok(directory.split('/').every(p => p && p !== '..' && p !== '.'), 'Invalid GitHub plugin directory')
    git('--literal-pathspecs', 'checkout', 'FETCH_HEAD', '--', directory)
    const root = realpathSync(join(dir, directory))
    ok(root.startsWith(dir + '/'), 'Invalid GitHub plugin path')
    return root
  }
  ok(location && !location.startsWith('/') && !/[:\\]/.test(location), 'Expected a path relative to docker/')
  const path = resolve('/release/docker', location)
  if (path === '/release' || path.startsWith('/release/')) return path
  const root = normalize(process.env.PLUGIN_EXTERNAL_ROOT || '.').replace(/\/$/, '')
  const external = normalize(location).replace(/\/$/, '')
  ok(external === root || external.startsWith(root + '/'), 'Outside PLUGIN_EXTERNAL_ROOT: ' + location)
  const mapped = resolve('/external', external.slice(root.length + 1))
  ok(mapped === '/external' || mapped.startsWith('/external/'), 'Invalid plugin path')
  return mapped
}

function prepare() {
  mkdirSync('/tmp/selected')
  const selected = new Set()
  const source = new Map()
  for (const raw of read('/release/docker/dsh/plugin').split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('source=')) {
      source.clear()
      const dir = sourceDirectory(line.slice(7).trim())
      for (const file of archives(dir)) {
        const path = join(dir, file)
        const { name } = manifest(path)
        ok(!source.has(name), 'Duplicate plugin in source: ' + name)
        source.set(name, path)
      }
      ok(source.size, 'No archives in ' + line)
    } else {
      ok(source.has(line) && !selected.has(line), 'Missing or duplicate plugin: ' + line)
      selected.add(line)
      copyFileSync(source.get(line), '/tmp/selected/' + String(selected.size).padStart(8, '0') + '.tgz')
    }
  }
  ok(selected.size, 'No plugins selected in docker/dsh/plugin')
}

function webBundles(names) {
  const bundles = [...PROFILE_TEMPLATES.web.bundles, ...names]
  const after = (name, ...extra) => {
    const i = bundles.indexOf(name)
    bundles.splice(i < 0 ? bundles.length : i + 1, 0, ...extra)
  }
  after('dsh-plugin-core-workspace-ssh', '@deepseek-ai/dsh-experimental-auto-review')
  after('dsh-plugin-compat-harness', '@deepseek-ai/dsh-timeline',
    '@deepseek-ai/dsh-experimental-session-titles-bundle', '@deepseek-ai/dsh-experimental-terminal-bundle')
  return bundles
}

function install() {
  const dir = join(process.env.DSH_HOME, 'profiles/web')
  const selected = new Map()
  for (const file of archives('/tmp/selected')) {
    const path = join('/tmp/selected', file)
    const { name } = manifest(path)
    selected.set(name, name + '@file:' + path)
  }
  initProfile(dir, webBundles(selected.keys()))
  const { overrides } = JSON.parse(read('/opt/dsh/package.json'))
  appendFileSync(join(dir, 'pnpm-workspace.yaml'), 'overrides: ' + JSON.stringify(overrides) + '\n')
  execFileSync('dsh', ['plugin', '--profile', 'web', 'add', '--save-exact', ...selected.values(), '--ignore-scripts'],
    { cwd: dir, stdio: 'inherit' })

  // The exported Profile contains the installed tree. No paths into the build stage may escape.
  const file = join(dir, 'package.json')
  const pkg = JSON.parse(read(file))
  for (const name of selected.keys()) {
    pkg.dependencies[name] = JSON.parse(read(join(dir, 'node_modules', name, 'package.json'))).version
  }
  writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n')
  const profile = loadProfileDirectory('dsh', dir, anchor)
  for (const skipped of profile.skippedBundles) throw new Error(skipped.reason)
  composeEntries([...profile.layers.map(layer => layer.patches), profile.patches])
  console.log('Installed Web plugins:', selected.size)
}

if (process.argv[2] === '--prepare') prepare()
else if (process.argv[2] === '--install') install()
else throw new Error('Expected --prepare or --install')
