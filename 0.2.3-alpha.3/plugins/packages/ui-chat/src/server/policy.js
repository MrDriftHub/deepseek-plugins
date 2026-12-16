import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import defaults from '../../ordinary-chat-policy.json' with { type: 'json' }
import builtin from '../../plugin-capabilities.json' with { type: 'json' }
import { bindSkills } from './skill-policy.js'

const fields = ['sections', 'contexts', 'tools', 'skills', 'skillProviders']
const essential = new Set(['working-directory:current', 'sandbox:policy', 'approval:policy'])
const validName = name => typeof name === 'string' && name.length <= 256 && /^[a-zA-Z0-9@_][a-zA-Z0-9_./:@-]*$/.test(name)

export function compile(policy, index) {
  if (!Array.isArray(policy?.disabledPlugins) || Object.keys(policy).length !== 1) throw Error('Invalid disabledPlugins')
  if (![1, 2].includes(index?.version) || index.dsh !== builtin.dsh || !index.plugins
    || typeof index.plugins !== 'object' || Array.isArray(index.plugins)) {
    throw Error('Incompatible plugin-capabilities.json')
  }
  const result = Object.fromEntries(fields.map(field => [field, new Set()]))
  for (const name of policy.disabledPlugins) {
    if (!validName(name)) throw Error('Invalid package name')
    const key = !Object.hasOwn(index.plugins, name) && name.startsWith('dsh-') ? '@deepseek-ai/' + name : name
    // A previous collector can still be running during a rolling upgrade.
    // Use its registrations, supplementing only the missing skill dimension.
    let record = Object.hasOwn(index.plugins, key) ? index.plugins[key] : undefined
    if (index.version === 1) {
      const known = Object.hasOwn(builtin.plugins, key) ? builtin.plugins[key] : undefined
      if (record) record = { ...record, skills: known?.skills ?? [], skillProviders: known?.skillProviders ?? [] }
      else if (known?.skills.length || known?.skillProviders.length) record = known
    }
    if (!record) throw Error('Missing registrations for ' + name)
    for (const field of fields) {
      const values = record[field]
      if (!Array.isArray(values) || !values.every(validName)) throw Error('Invalid index entry for ' + name)
      for (const id of values) result[field].add(id)
    }
    if (!fields.some(field => record[field].length)) throw Error('Empty index entry for ' + name)
  }
  if (result.tools.has('run_code') || [...essential].some(key => result.contexts.has(key))) {
    throw Error('Policy targets a reserved runtime capability')
  }
  return result
}

export function policyStore(logger, home = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  const dir = join(home, 'storages', 'ui-chat')
  const config = join(dir, 'ordinary-chat-policy.json')
  const catalog = join(dir, 'plugin-capabilities.json')
  let current, last, warning, pending
  async function load() {
    try {
      const [raw, external] = await Promise.all([readFile(config, 'utf8'), readFile(catalog, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error
        return undefined
      })])
      if (last?.raw === raw && last.external === external) {
        warning = undefined
        return current
      }
      const next = compile(JSON.parse(raw), external === undefined ? builtin : JSON.parse(external))
      current = next
      last = { raw, external }
      warning = undefined
      logger.info('普通对话策略生效，屏蔽 %d 条提示、%d 条上下文、%d 项工具、%d 项技能、%d 个技能来源',
        next.sections.size, next.contexts.size, next.tools.size, next.skills.size, next.skillProviders.size)
    } catch (error) {
      const reason = error instanceof SyntaxError ? 'Invalid JSON' : error.message
      if (warning !== reason) logger.warn('普通对话策略未更新，%s', reason)
      warning = reason
    }
    return current
  }
  const refresh = () => pending ??= load().finally(() => { pending = undefined })
  const requirePolicy = () => {
    if (!current) throw Error('普通对话策略不可用，请检查配置及插件索引。')
    return current
  }
  return {
    async init() {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      try {
        await writeFile(config, JSON.stringify(defaults, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      await refresh()
    },
    async refresh() {
      await refresh()
      return requirePolicy()
    },
    current: requirePolicy,
  }
}

// Only called from platform.ordinaryChat.v1.bind, after the Agent joins its preset.
// Sections and runtime facts have independent namespaces, even when their IDs match.
export function bindPolicy(agentCtx, initial, initialPrompts) {
  const tools = agentCtx.get('tools')
  const prompts = agentCtx.get('systemPrompt')
  if (!prompts || !tools) throw Error('Ordinary chat needs scoped tool and prompt registries')
  const active = new Map()
  const updateSkills = bindSkills(agentCtx)
  let current, currentPrompts, release
  function update(next, settings) {
    if (next === current && settings === currentPrompts) return
    const desired = new Map()
    for (const field of ['sections', 'contexts']) {
      for (const name of next[field]) desired.set(field + '/' + name, { name, field, text: '', order: 0 })
    }
    // Existing policy masks take precedence. Defaults leave the native section untouched.
    const add = (name, order, text) => {
      if (!next.sections.has(name)) desired.set('sections/' + name, { field: 'sections', name, order, text })
    }
    if (settings) {
      for (const [identity, name, position] of [
        [settings.framework, 'harness:identity', 'HARNESS_IDENTITY'],
        [settings.assistant, 'deployment:persona-prefix', 'DEPLOYMENT_PERSONA_PREFIX'],
      ]) {
        if (identity.mode === 'custom') add(name, prompts.getSectionOrder(position), identity.text)
      }
      if (settings.additional) add('ui-chat:additional', prompts.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') + 1, settings.additional)
    }
    const changed = current !== next
    const revoke = changed && next.tools.size ? tools.restrict({ deny: [...next.tools] }) : undefined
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
    currentPrompts = settings
  }
  update(initial, initialPrompts)
  return { update, denies: name => current.tools.has(name) }
}
