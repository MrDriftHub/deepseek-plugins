// Business packages own the public types. Only a deliberate sync can change
// the provider's type snapshots. None of these files are runtime dependencies.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { root, workspacePackages } from './workspace-layout.mjs'

const base = fileURLToPath(root)
const provider = 'dsh-plugin-core-postgres'
const stores = {
  'app-chat': 'chat', 'app-prompt': 'prompt', 'app-memory': 'memory', 'app-rag': 'rag',
  'app-rag-evaluation': 'rag-evaluation', 'app-skills': 'skills',
  'core-access': 'access', 'core-authentication': 'authentication', 'core-identity': 'identity',
  'core-models': 'models', 'core-workspace': 'workspace',
  'system-monitoring': 'monitoring', 'tool-database': 'database-tool',
}
const targets = new Set([
  'app-rag/src/server/vectors/pgvector.js', // external vector index
  'tool-database/src/server/query/execute.ts', // user's query target
])
const fileWriters = new Set([
  'app-rag/src/server/imports/queue.js',
  'core-workspace-ssh/src/native/ptc-directory.ts', // immutable PTC entry in a per-process temporary directory
])
const errors = []
const read = path => readFile(join(base, path), 'utf8')
const sync = process.argv.includes('--sync')
const entries = new Set()
let count = 0

function typeOnly(stmt) {
  if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) return true
  if (ts.isImportDeclaration(stmt) && !stmt.importClause?.isTypeOnly) return false
  if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly) return false
  return /^(?:@deepseek-ai\/dsh-|node:)/.test(stmt.moduleSpecifier?.text ?? '')
}
async function checkContract(path, pkg, key) {
  const rel = 'src/contracts/persistence.ts'
  const file = path + rel
  const code = await read(file)
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
  if (tree.parseDiagnostics.length || !tree.statements.length || !tree.statements.every(typeOnly)) {
    errors.push(file + ' must be a standalone type contract')
    return
  }
  if (pkg.exports?.['./persistence']?.types !== './' + rel ||
      !pkg.files?.some(f => f === rel || rel.startsWith(f + '/'))) errors.push(file + ' must ship in ./persistence')
  const snapshot = 'packages/' + provider + '/src/contracts/' + key + '.ts'
  if (sync) await writeFile(join(base, snapshot), code)
  if (await read(snapshot) !== code) errors.push(file + ' differs from ' + snapshot + ' (review, then use --sync)')
}

async function scan(dir, name, sub = '') {
  for (const entry of await readdir(join(base, dir, sub), {withFileTypes:true})) {
    if (entry.name.startsWith('.') || /^(lib|node_modules|tests|scripts|dist|coverage)$/.test(entry.name)) continue
    const rel = sub + entry.name
    if (entry.isDirectory()) {
      await scan(dir, name, rel + '/')
      continue
    }
    if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?|ya?ml)$/.test(rel) || rel === 'build.mjs') continue
    const code = await read(dir + rel)
    const id = name + '/' + rel
    if (/\b(?:postgresPersistence|ownedPool|DSH_PERSISTENCE_POSTGRES_\w+|kv_(?:globals|records|units))\b|(?:storageBackend|backend):\s*['"]?postgres\b|dsh-plugin-core-postgres\//.test(code))
      errors.push(id + ' binds a private PostgreSQL implementation')
    if (!targets.has(id) && (/(?:from\s*|(?:import|require)\s*\(\s*|import\s*)['"](?:pg|pg-native|postgres|node:sqlite|better-sqlite3|mysql2|sqlite3)(?:\/[^'"]*)?['"]/.test(code) ||
        /\b(?:CREATE|ALTER|DROP)\s+TABLE\s+[\w"$]|(?:pool|client|db)\.query\s*\(/i.test(code)))
      errors.push(id + ' directly uses a database')
    if (!fileWriters.has(id) && /\b(?:writeFile(?:Sync|Atomic)?|appendFile(?:Sync)?|atomicWriteFile)\s*\(/.test(code))
      errors.push(id + ' writes a local file, review the persistence boundary')
  }
}

for await (const {name, path} of workspacePackages()) {
  count++
  if (name === provider) continue
  const key = name.replace(/^dsh-plugin-/, '')
  const pkg = JSON.parse(await read(path + 'package.json'))
  if (stores[key]) {
    await checkContract(path, pkg, stores[key])
    entries.add(key)
  } else if (pkg.exports?.['./persistence']?.types) errors.push(name + ' has an unmapped persistence contract')
  for (const dep of Object.keys({...pkg.dependencies, ...pkg.optionalDependencies})) {
    if (dep === provider || (/^(pg|postgres|pg-native|better-sqlite3|mysql2|sqlite3)$/.test(dep) &&
        ![...targets].some(f => f.startsWith(key + '/')))) errors.push(name + ' depends on ' + dep)
  }
  await scan(path, key)
}
for (const owner of Object.keys(stores)) if (!entries.has(owner)) errors.push('Missing contract owner ' + owner)
const patch = await read('packages/' + provider + '/cordis.patch.yml')
const rows = patch.split(/^\s*- id: /m).filter(row => row.includes("name: '" + provider))
if (!rows.length || !rows.every(row => row.includes('isolate: { postgresPersistence: dsh-persistence-private }')))
  errors.push('Keep the database service isolated across all provider entries')
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else console.log('Checked %d plugins, %d storage contracts and %d isolated provider entries', count, entries.size, rows.length)
