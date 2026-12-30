import { posix } from 'node:path'
import { pathFor, prepareDirectory, today } from './directory.js'
import { bindPolicy } from '../policy/bind.js'

// Existing account execution boundary. A presentation policy can only narrow it.
const denied = ['bash', 'pwsh', 'powershell', 'shell', 'terminal', 'start_terminal', 'write_stdin',
  'spawn_agent', 'send_input', 'send_message', 'wait_agent', 'close_agent', 'resume_agent',
  'subagent', 'subagent_fork', 'list_agents', 'list_subagent_models', 'apply_patch', 'git', 'execute_command', 'exec_command',
  'job_list', 'job_output', 'job_kill', 'workflow', 'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view',
  'cordis_inspect', 'plugin_manager', 'plugin_market']
const unavailable = () => { throw new Error('Ordinary session is unavailable') }

// No separate session store, model client, file route or discovery of installed
// features. The account runtime owns native creation, restoration and execution.
export function policy(ctx, policies, prompt) {
  const homes = ctx.get('platform.workspaceOwnership')
  const homeOf = id => homes.accountHome(id) ?? unavailable()
  const accepts = (accountId, id, cwd) => {
    try {
      const home = homeOf(accountId)
      return cwd === pathFor(home, id, posix.basename(posix.dirname(cwd)))
    } catch { return false }
  }
  const mounted = new WeakMap()
  return Object.freeze({
    accepts,
    async prepare(accountId, id, signal) {
      await policies.refresh()
      signal.throwIfAborted()
      // The controller binds the home first. Opening this Agent's own SSH
      // scope creates and verifies its private directory before binding.
      return pathFor(homeOf(accountId), id, today())
    },
    async restore(accountId, id, cwd, signal) {
      if (!accepts(accountId, id, cwd)) unavailable()
      await policies.refresh()
      signal.throwIfAborted()
      if (!accepts(accountId, id, cwd)) unavailable()
    },
    bind(agentCtx, agent, accountId) {
      const id = agent.session.header.id
      if (!accepts(accountId, id, agent.session.header.cwd)) unavailable()
      const inside = path => accepts(accountId, id, path)
      const directory = agentCtx.get('workingDirectory')
      if (!directory || !inside(directory.get(agent.session))) unavailable()
      const rules = bindPolicy(agentCtx, policies.current(), prompt.current())
      mounted.set(agent, { accountId, rules })
      agentCtx.effect(() => () => mounted.delete(agent))
      // Restrictions belong to this Agent scope. Do not enable any optional feature here.
      const tools = agentCtx.get('tools')
      agentCtx.effect(() => tools.restrict({ deny: denied }))
      agentCtx.effect(() => tools.guard(exec => {
        if (exec.agent !== agent) return
        if (rules.denies(exec.name) || denied.includes(exec.name) || exec.name === 'run_code') return '此操作需要在项目会话中执行。'
        const cwd = directory.get(agent.session)
        if (!inside(cwd)) return '会话目录不可用。'
      }))
      agentCtx.on('working-directory/access', async ({ agent: target, path }, next) => {
        if (target !== agent) return next()
        if (path !== null && !inside(path)) unavailable()
        const result = await next()
        if (!inside(result)) unavailable()
        return result
      })
    },
    async beforeInput(agent, accountId, signal) {
      const binding = mounted.get(agent)
      const check = () => {
        signal.throwIfAborted()
        if (ctx.get('userAuth')?.authorizeUser(accountId, 'system.self.access')?.user.id !== accountId
          || !binding || binding.accountId !== accountId || mounted.get(agent) !== binding) unavailable()
      }
      check()
      const nextPolicy = await policies.refresh()
      check()
      binding.rules.update(nextPolicy, prompt.current())
      const id = agent.session.header.id
      const directory = agent.ctx.get('workingDirectory')
      const current = directory.get(agent.session)
      if (!accepts(accountId, id, current)) unavailable()
      const home = homeOf(accountId)
      const day = today()
      if (current === pathFor(home, id, day)) return
      if (agent.status === 'running') unavailable()
      const next = await prepareDirectory(ctx, accountId, id, home, day, signal)
      check()
      if (await directory.set(agent, next, signal) !== next) unavailable()
    },
  })
}
