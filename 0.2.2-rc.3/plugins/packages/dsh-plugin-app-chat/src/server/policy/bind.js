import { scopeOf, scopeParentOf } from '@deepseek-ai/dsh-scope'
import { bindSkills } from './skills.js'

// RC validates every name against the inherited registry. The execution guard
// still checks the complete policy, including tools registered after binding.
export function restrictRegistered(agentCtx, names) {
  const tools = agentCtx.get('tools')
  const scope = scopeOf(agentCtx)
  // Inspect the preset before the Agent's own masks, including on policy reload.
  const parent = scope && scopeParentOf(scope)
  const deny = [...names].filter(name => tools.get(name, parent) !== undefined)
  if (deny.length) return tools.restrict({ deny })
}

// Only called from platform.ordinaryChat.bind, after the Agent joins its preset.
// Sections and runtime facts have independent namespaces, even when their IDs match.
export function bindPolicy(agentCtx, initial, initialPrompts) {
  const tools = agentCtx.get('tools')
  const prompts = agentCtx.get('systemPrompt')
  if (!prompts || !tools) throw Error('Ordinary chat needs scoped tool and prompt registries')
  const active = new Map()
  const updateSkills = bindSkills(agentCtx)
  let current, currentPrompts, release
  function update(next, sections) {
    if (next === current && sections === currentPrompts) return
    const desired = new Map()
    for (const field of ['sections', 'contexts']) {
      for (const name of next[field]) desired.set(field + '/' + name, { name, field, text: '', order: 0 })
    }
    // Policy masks always take precedence over an optional contribution.
    for (const { name, order, text } of sections ?? []) {
      if (!next.sections.has(name)) desired.set('sections/' + name, { field: 'sections', name, order, text })
    }
    const changed = current !== next
    const revoke = changed && next.tools.size ? restrictRegistered(agentCtx, next.tools) : undefined
    const added = new Map()
    try {
      for (const [key, { field, ...spec }] of desired) {
        const old = active.get(key)
        if (old?.text === spec.text && old.order === spec.order) continue
        const dispose = field === 'sections' ? prompts.section(spec) : prompts.context(spec)
        added.set(key, { ...spec, dispose })
      }
      if (changed) updateSkills(next)
    } catch (error) {
      revoke?.()
      for (const entry of added.values()) entry.dispose()
      throw error
    }
    for (const [key, entry] of active) {
      if (desired.has(key) && !added.has(key)) continue
      entry.dispose()
      active.delete(key)
    }
    for (const [key, entry] of added) active.set(key, entry)
    if (changed) {
      release?.()
      release = revoke
    }
    current = next
    currentPrompts = sections
  }
  update(initial, initialPrompts)
  return { update, denies: name => current.tools.has(name) }
}
