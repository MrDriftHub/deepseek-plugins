// Run outside the Web service. Docker only gets the collector and optional package tree.
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync, renameSync, writeFileSync, unlinkSync, statSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { randomUUID } from 'node:crypto'
import { withPostgres } from './postgres.mjs'
import { setTimeout as sleep } from 'node:timers/promises'

const { values: args } = parseArgs({ options: {
  profile: { type: 'string' }, policy: { type: 'string' }, output: { type: 'string' },
  bundle: { type: 'string', multiple: true }, watch: { type: 'boolean' },
  preload: { type: 'string', multiple: true },
  'postgres-image': { type: 'string' },
  image: { type: 'string', default: 'deepseek-harness:0.2.2-rc.5' },
} })
if (!args.output || !args.policy) throw Error('Required: --policy FILE --output FILE')
const here = fileURLToPath(new URL('.', import.meta.url))
const output = resolve(args.output)
if (output === resolve(args.policy)) throw Error('Output must not replace the policy')
if (args.profile && output === resolve(args.profile, 'package.json')) throw Error('Output must not replace the profile')
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const engine = '0.2.2-rc.5'
const official = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-experimental-terminal-bundle']

function collect(last) {
  const policy = read(args.policy)
  const disabledPlugins = policy?.disabledPlugins
  if (!Array.isArray(disabledPlugins) || Object.keys(policy).some(key => key !== 'disabledPlugins' && key !== 'autoOpen')
    || (Object.hasOwn(policy, 'autoOpen') && typeof policy.autoOpen !== 'boolean')
    || disabledPlugins.some(name => typeof name !== 'string' || !/^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/iu.test(name))) {
    throw Error('Invalid disabledPlugins')
  }
  const profile = args.profile && read(resolve(args.profile, 'package.json'))
  const active = new Set(profile?.dsh?.profile?.bundles ?? [])
  const requested = disabledPlugins.map(name => name.startsWith('dsh-') && !active.has(name) ? '@deepseek-ai/' + name : name)
  const extras = new Set(args.bundle ?? [])
  for (const name of requested) if (active.has(name) && !official.includes(name)) extras.add(name)
  // Optional providers may supply dependencies without registering any capabilities themselves.
  for (const name of args.preload ?? []) if (active.has(name) && !official.includes(name)) extras.add(name)
  const modules = args.profile && resolve(args.profile, 'node_modules')
  for (const name of extras) {
    if (!active.has(name) || !/^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/iu.test(name)) {
      throw Error('Not an enabled package in the supplied profile: ' + name)
    }
  }
  const bundles = [...new Set([...official, ...extras])]
  const installed = [...extras].map(name => {
    const path = resolve(modules, name, 'package.json')
    const pkg = read(path)
    if (pkg.name !== name) throw Error('Unexpected installed package for ' + name)
    return [pkg.name, pkg.version, statSync(path).mtimeMs]
  })
  const postgres = args['postgres-image']
  if (postgres !== undefined && !extras.has('dsh-plugin-core-postgres')) {
    throw Error('--postgres-image requires --preload dsh-plugin-core-postgres enabled in the selected profile')
  }
  const revision = JSON.stringify([args.image, postgres, profile, bundles, requested, installed])
  if (last === revision && existsSync(output)) return last
  const flags = ['run', '--rm', '--pull=never', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--user=1000:1000', '--workdir=/opt/dsh', '--pids-limit=180',
    '--tmpfs=/tmp:rw,exec,nosuid,nodev,size=384m,mode=1777', '--env=HOME=/tmp',
    '--env=DSH_HOME=/tmp/index-home', '--env=DSH_INDEX_DISPOSABLE=1', '--env=DSH_TELEMETRY_DISABLED=1',
    '--mount=type=bind,src=' + here + ',dst=/opt/dsh/collect,readonly']
  // Node resolves a plugin's dependencies from its real path, including hoisted siblings.
  if (extras.size) flags.push('--mount=type=bind,src=' + modules + ',dst=/opt/dsh/installed/node_modules,readonly')
  // Never forward host credentials, profile overrides, shell commands or session data.
  const run = (network, environment) => execFileSync('docker', [
    ...flags, '--network=' + network, ...Object.keys(environment).map(key => '--env=' + key), '--entrypoint=node',
    args.image, '/opt/dsh/collect/boot.mjs', JSON.stringify(bundles),
  ], { encoding: 'utf8', timeout: 60000, env: { ...process.env, ...environment } })
  const raw = postgres === undefined ? run('none', {}) : withPostgres(postgres, run)
  const index = JSON.parse(raw)
  if (index.version !== 2 || index.dsh !== engine) throw Error('Unexpected DSH index version')
  const fields = ['sections', 'contexts', 'tools', 'skills', 'skillProviders']
  const identifier = value => typeof value === 'string' && value.length <= 256 && /^[a-zA-Z0-9@_][a-zA-Z0-9_./:@-]*$/.test(value)
  for (const [name, entry] of Object.entries(index.plugins)) {
    if (!identifier(name) || Object.keys(entry).length !== fields.length
      || !fields.every(key => Array.isArray(entry[key]) && entry[key].every(identifier))) {
      throw Error('Invalid registration data in the isolated index')
    }
  }
  for (const pkg of new Set([...requested, ...(args.bundle ?? [])])) {
    if (!Object.hasOwn(index.plugins, pkg) || !fields.some(key => index.plugins[pkg][key].length)) {
      throw Error('No observed registrations for ' + pkg)
    }
  }
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 })
  const tmp = output + '.' + randomUUID()
  try {
    writeFileSync(tmp, JSON.stringify(index, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    renameSync(tmp, output)
  } catch (err) {
    try { unlinkSync(tmp) } catch {}
    throw err
  }
  console.log('Indexed ' + Object.keys(index.plugins).length + ' packages in ' + output)
  return revision
}

let revision, error, retry = 5000
do {
  try {
    revision = collect(revision)
    error = undefined
    retry = 5000
  } catch (err) {
    if (!args.watch) throw err
    if (err.message !== error) console.error('Index unchanged:', err.message)
    else retry = Math.min(60000, retry * 2)
    error = err.message
  }
  if (args.watch) await sleep(retry)
} while (args.watch)
