import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { isPackagePlaceholder } from './workspace-layout.mjs'

// The plugins workspace validates itself; no external checkout is read.
const root = new URL('../', import.meta.url)

/** Parse `major.minor.patch` with an optional prerelease tail. */
function parse(value) {
  const [core, pre = ''] = String(value).split('-')
  const [major, minor, patch] = core.split('.').map(Number)
  return { major, minor, patch, pre }
}

/** Compare two prerelease tails with semver precedence. */
function comparePre(one, two) {
  if (one === two) return 0
  if (one === '') return 1
  if (two === '') return -1
  const left = one.split('.')
  const right = two.split('.')
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index]
    const b = right[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    const aNumber = /^\d+$/u.test(a)
    const bNumber = /^\d+$/u.test(b)
    if (aNumber && bNumber) {
      if (Number(a) !== Number(b)) return Number(a) > Number(b) ? 1 : -1
      continue
    }
    if (aNumber !== bNumber) return aNumber ? -1 : 1
    if (a !== b) return a > b ? 1 : -1
  }
  return 0
}

/** Compare two versions. */
function compare(one, two) {
  for (const key of ['major', 'minor', 'patch']) {
    if (one[key] !== two[key]) return one[key] > two[key] ? 1 : -1
  }
  return comparePre(one.pre, two.pre)
}

/** Whether one version satisfies one comparator. */
function satisfiesComparator(version, token) {
  const matched = /^(>=|<=|>|<|=|\^|~)?(.+)$/u.exec(token)
  const operator = matched[1] ?? '='
  const target = parse(matched[2])
  const result = compare(version, target)
  switch (operator) {
    case '>=': return result >= 0
    case '>': return result > 0
    case '<=': return result <= 0
    case '<': return result < 0
    case '^': return result >= 0 && (target.major === 0
      ? version.major === 0 && version.minor === target.minor
      : version.major === target.major)
    case '~': return result >= 0 && version.major === target.major && version.minor === target.minor
    case '=': return result === 0
    default: throw new Error(`unsupported version comparator: ${token}`)
  }
}

/** Whether one version satisfies a space-separated comparator set. */
function satisfies(version, range) {
  const value = parse(version)
  return String(range).trim().split(/\s+/u).filter(Boolean).every(token => satisfiesComparator(value, token))
}

const packagePaths = []
for (const entry of await readdir(new URL('packages/', root), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const path = `packages/${entry.name}/`
  if (!await isPackagePlaceholder(new URL(path, root), entry.name)) packagePaths.push(path)
}

let count = 0
for (const path of packagePaths) {
  const packageDir = new URL(path, root)
  const manifest = JSON.parse(await readFile(new URL('package.json', packageDir), 'utf8'))
  if (typeof manifest.scripts?.pack !== 'string') continue
  const version = (await readFile(new URL('version', packageDir), 'utf8')).trim()
  // Each package names the DSH release it was built against, then its own
  // three-part version; packages may target different DSH builds.
  const named = /^(.*)-(\d+\.\d+\.\d+)$/u.exec(version)
  assert.ok(named, `${path}version must be <DSH version>-<plugin major.minor.patch>.`)
  const dshVersion = named[1]
  assert.equal(manifest.version, version, `${path}: package.json and version differ.`)
  assert.ok(satisfies(dshVersion, manifest.engines.dsh), `${path}: DSH compatibility excludes ${dshVersion}.`)
  assert.ok(manifest.files.includes('version'), `${path}: version missing from files.`)
  assert.equal(manifest.exports['./version'], './version', `${path}: the version export is missing.`)
  count++
}
console.log(`Validated ${count} package version files.`)
