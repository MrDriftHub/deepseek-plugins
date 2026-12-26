// Agent preset config is replaced as a whole. Derive the override at build
// time from the pinned Web distribution, never from a running user's profile.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { load, dump } from 'js-yaml'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'

const parseEntryYaml = text => load(text, { schema: entryListSchema })
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const dsh = createRequire(import.meta.resolve('@deepseek-ai/dsh/package.json'))
assert.equal(dsh('@deepseek-ai/dsh-web-app/package.json').version, manifest.engines.dsh)
assert.equal(dsh('@deepseek-ai/dsh-base/package.json').version, manifest.engines.dsh)

function findRow(entries, id, name) {
  const matches = entries.filter(entry => entry.id === id)
  assert.equal(matches.length, 1, 'Expected a single ' + id)
  assert.equal(matches[0].name, '@deepseek-ai/dsh-' + name)
  return matches[0]
}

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
  const engine = findRow(group.config, 'compaction-basic', 'compaction-basic')
  engine.id = 'memory-compaction'
  engine.name = manifest.name + '/compaction'
  findRow(group.config, 'command-compact', 'command-compact').name = manifest.name + '/command'
  if (id === 'minimal') {
    assert(!group.config.some(entry => entry.id === 'tool-result-pruner'))
  } else {
    assert.equal(group.isolate.toolResultPruner, true)
    findRow(group.config, 'tool-result-pruner', 'compaction-tool-result-pruner').name = manifest.name + '/pruning'
  }
  // Leave disabled/activation rules to the surrounding profile.
  return { id: row.id, name: row.name, config: row.config }
}

const presets = await Promise.all(['standard', 'ptc', 'minimal', 'cordis'].map(overridePreset))
// A host-wide projection must stay available even when memory.storage is absent.
const base = parseEntryYaml(await readFile(dsh.resolve('@deepseek-ai/dsh-base/cordis.patch.yml'), 'utf8'))
const images = findRow(base.flatMap(patch => patch.insert ?? []), 'image-offload', 'compaction-image-offload')
const patches = [
  { id: images.id, name: images.name, disabled: true },
  { insert: [
    { id: 'memory-image-offload', name: manifest.name + '/images' },
    { id: 'memory', name: manifest.name },
  ] },
  ...presets,
]
const yaml = dump(patches, { schema: entryListSchema, lineWidth: -1 })
assert.deepEqual(parseEntryYaml(yaml), patches)
if (!process.argv.includes('--check')) {
  await writeFile(new URL('../lib/cordis.patch.yml', import.meta.url), yaml)
}
