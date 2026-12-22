// This module must never be activated in a serving Web Profile.
if (process.env.DSH_INDEX_DISPOSABLE !== '1' || process.env.DSH_HOME !== '/tmp/index-home') {
  throw Error('The capability collector requires a disposable DSH process')
}
const entries = new Map()
const fields = () => ({ sections: new Set(), contexts: new Set(), tools: new Set(), skills: new Set(), skillProviders: new Set() })
const ACTIVE = 2 // Cordis FiberState.ACTIVE (const enum in this release)

export function observe(ctx, kind, value) {
  const entry = ctx.fiber.entry
  const name = entry?.options.name
  if (!name || name.startsWith('/') || name.startsWith('.') || name.includes(':')) return
  if (!entries.has(entry)) entries.set(entry, { ...fields(), registry: new Set() })
  entries.get(entry)[kind].add(value)
}

export function snapshot(skills) {
  const packages = new Map()
  for (const [entry, record] of entries) {
    if (entry.disabled || entry.fiber?.state !== ACTIVE) continue
    // Cordis entries can use package subpaths such as @scope/plugin/tools.
    const spec = entry.options.name
    const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
    if (!packages.has(name)) packages.set(name, fields())
    const target = packages.get(name)
    for (const kind of Object.keys(target)) for (const id of record[kind]) target[kind].add(id)
    for (const registry of record.registry) for (const tool of registry.getAll()) target.tools.add(tool.name)
    for (const skill of skills) if (record.skillProviders.has(skill.provider)) target.skills.add(skill.name)
  }
  return Object.fromEntries([...packages].sort(([a], [b]) => a.localeCompare(b)).map(([name, kinds]) =>
    [name, Object.fromEntries(Object.entries(kinds).map(([kind, items]) => [kind, [...items].sort()]))]))
}
