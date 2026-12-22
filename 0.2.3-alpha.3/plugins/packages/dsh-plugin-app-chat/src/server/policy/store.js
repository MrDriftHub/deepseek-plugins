import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import defaults from '../../../ordinary-chat-policy.json' with { type: 'json' }
import builtin from '../../../plugin-capabilities.json' with { type: 'json' }

const fields = ['sections', 'contexts', 'tools', 'skills', 'skillProviders']
const essential = new Set(['working-directory:current', 'sandbox:policy', 'approval:policy'])
const validName = name => typeof name === 'string' && name.length <= 256 && /^[a-zA-Z0-9@_][a-zA-Z0-9_./:@-]*$/.test(name)

export function compile(policy, index) {
  if (!Array.isArray(policy?.disabledPlugins) || Object.keys(policy).some(key => key !== 'disabledPlugins' && key !== 'autoOpen')
    || (Object.hasOwn(policy, 'autoOpen') && typeof policy.autoOpen !== 'boolean')) throw Error('Invalid chat policy')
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
  return { ...result, autoOpen: policy.autoOpen ?? true }
}

export function policyStore(logger, storage, home = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  const dir = join(home, 'storages', 'ui-chat')
  // The generated capabilities catalogue is read-only packaging metadata.
  const catalog = join(dir, 'plugin-capabilities.json')
  let current, last, warning, pending
  async function load() {
    try {
      const [raw, external] = await Promise.all([storage.read(), readFile(catalog, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error
        return undefined
      })])
      if (last && last.raw === raw?.revision && last.external === external) {
        warning = undefined
        return current
      }
      const next = compile(raw?.value ?? defaults, external === undefined ? builtin : JSON.parse(external))
      current = next
      last = { raw: raw?.revision, external }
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
      if (!await storage.read()) {
        await storage.save('default', { revision: randomUUID(), value: defaults }, () => {})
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
