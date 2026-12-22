// Verify the effective Web composition against the image's trusted Cordis declarations.
import { deepStrictEqual, ok, partialDeepStrictEqual } from 'node:assert'
import { globSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { composeEntries, loadOverlayPatches, loadProfileDirectory, readProfilePatches } from '@deepseek-ai/dsh-app-boot'

// DSH can skip a bundle and still boot. Check effective rows against the
// release's read-only Cordis declarations, never against the incoming archive.
function checkWeb(profile) {
  const patches = readProfilePatches('dsh', { home: process.env.DSH_HOME, overlayPaths: [],
    telemetryDisabledEnv: process.env.DSH_TELEMETRY_DISABLED }, profile)
  const rows = new Map()
  for (const row of composeEntries([patches])) {
    if (!row.id) continue
    ok(!rows.has(row.id), 'Duplicate Web entry: ' + row.id)
    rows.set(row.id, row)
  }
  const bundled = composeEntries(profile.layers.map(layer => layer.patches))
  const required = new Set(['user-authentication', 'core-identity', 'core-access', 'account-carrier',
    'account-sessions', 'storage-postgres', 'ui-request-diagnostics'])
  const cwd = resolve(import.meta.dirname, '../../packages')
  for (const file of globSync('dsh-plugin-{core,system}-*/cordis.patch.yml', { cwd })) {
    const rules = loadOverlayPatches('dsh', join(cwd, file))
    const entries = rules.flatMap(rule => rule.insert ?? [])
    if (!entries.some(entry => required.has(entry.id))) continue
    for (const { id, name, disabled, isolate, inject } of [...entries, ...rules]) {
      if (!id) continue
      required.delete(id)
      const row = rows.get(id)
      if (disabled === true) ok(!row || row.disabled === true, 'Unsafe Web entry: ' + id)
      if (disabled === undefined && (name || inject || isolate)) {
        ok(row?.name && !row.disabled && (!name || name === row.name) && bundled.some(e => e.id === id && e.name === row.name),
          'Missing or disabled Web entry: ' + id)
        if (isolate) partialDeepStrictEqual(row.isolate, isolate, 'Missing Web isolation: ' + id)
        if (inject) deepStrictEqual(row.inject, inject, 'Changed Web startup dependencies: ' + id)
      }
    }
  }
  ok(!required.size, 'Missing trusted Cordis declarations: ' + [...required].join(', '))
}

const anchor = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh/package.json'))
checkWeb(loadProfileDirectory('dsh', join(process.env.DSH_HOME, 'profiles/web'), anchor))
