// Agent preset config is replaced as a whole. Derive the override at build
// time from the pinned Web distribution, never from a running user's profile.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { parseEntryYaml, stringifyEntryYaml } from '@deepseek-ai/cordis-plugin-include'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const dsh = createRequire(import.meta.resolve('@deepseek-ai/dsh/package.json'))
assert.equal(dsh('@deepseek-ai/dsh-web-app/package.json').version, manifest.engines.dsh)

async function overridePreset(id) {
  const path = dsh.resolve(`@deepseek-ai/dsh-web-app/presets/${id}.patch.yml`)
  const patches = parseEntryYaml(await readFile(path, 'utf8'))
  const rows = patches.flatMap(patch => patch.insert ?? []).filter(row => row.id === `preset-${id}`)
  assert.equal(rows.length, 1, `Expected one declaration for preset ${id}`)
  const [row] = rows
  assert.equal(row.name, '@deepseek-ai/dsh-agent-preset')
  assert.equal(row.config.id, id)
  const group = row.config.plugins.find(entry => entry.id === 'compaction')
  assert.equal(group?.isolate?.compaction, true, `Missing compaction realm in ${id}`)
  const engines = group.config.filter(entry => entry.id === 'compaction-basic')
  assert.equal(engines.length, 1, `Unexpected compaction providers in ${id}`)
  const [engine] = engines
  assert.equal(engine.name, '@deepseek-ai/dsh-compaction-basic')
  engine.id = 'memory-compaction'
  engine.name = manifest.name + '/compaction'
  // Leave disabled/activation rules to the surrounding profile.
  return { id: row.id, name: row.name, config: row.config }
}

const presets = await Promise.all(['standard', 'ptc', 'minimal', 'cordis'].map(overridePreset))
const patches = [{ insert: [{ id: 'memory', name: manifest.name }] }, ...presets]
const yaml = stringifyEntryYaml(patches, { lineWidth: -1 })
assert.deepEqual(parseEntryYaml(yaml), patches)
if (!process.argv.includes('--check')) {
  await writeFile(new URL('../lib/cordis.patch.yml', import.meta.url), yaml)
}
