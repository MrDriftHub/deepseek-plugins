import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { pathFor, prepareDirectory, today } from './directory.js'
import { bindPolicy, policyStore } from './policy.js'
import { mayManagePrompts, promptSettings } from './prompt-settings.js'

export const name = 'ordinary-chat'
export const inject = ['webServer', 'userAuth', 'platform.sessionOwnership.v1',
  'platform.workspaceOwnership.v1', 'platform.workspaceExecution.v1']
const key = 'platform.ordinaryChat.v1'
// Existing account execution boundary. A presentation policy can only narrow it.
const denied = ['bash', 'pwsh', 'powershell', 'shell', 'terminal', 'start_terminal', 'write_stdin',
  'spawn_agent', 'send_input', 'send_message', 'wait_agent', 'close_agent', 'resume_agent',
  'subagent', 'subagent_fork', 'list_agents', 'list_subagent_models', 'apply_patch', 'git', 'execute_command', 'exec_command',
  'job_list', 'job_output', 'job_kill', 'workflow', 'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view',
  'cordis_inspect', 'plugin_manager', 'plugin_market']
const unavailable = () => { throw new Error('Ordinary session is unavailable') }

// No separate session store, model client, file route or discovery of installed
// features. The account runtime owns native creation, restoration and execution.
export function policy(ctx, policies, settings) {
  const homes = ctx.get('platform.workspaceOwnership.v1')
  const homeOf = id => homes.accountHome(id) ?? unavailable()
  const accepts = (accountId, id, cwd) => {
    try {
      const home = homeOf(accountId)
      return cwd === pathFor(home, id, posix.basename(posix.dirname(cwd)))
    } catch { return false }
  }
  const mounted = new WeakMap()
  return Object.freeze({
    version: 1,
    accepts,
    async prepare(accountId, id, signal) {
      await policies.refresh()
      const home = await homes.ensureAccountHome(accountId, signal)
      if (homeOf(accountId) !== home) unavailable()
      return prepareDirectory(ctx, accountId, id, home, today(), signal)
    },
    async restore(accountId, id, cwd, signal) {
      if (!accepts(accountId, id, cwd)) unavailable()
      await policies.refresh()
      await prepareDirectory(ctx, accountId, id, homeOf(accountId), posix.basename(posix.dirname(cwd)), signal)
    },
    bind(agentCtx, agent, accountId) {
      const id = agent.session.header.id
      if (!accepts(accountId, id, agent.session.header.cwd)) unavailable()
      const inside = path => accepts(accountId, id, path)
      const directory = agentCtx.get('workingDirectory')
      if (!directory || !inside(directory.get(agent.session))) unavailable()
      const rules = bindPolicy(agentCtx, policies.current(), settings.current())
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
      if (!binding || binding.accountId !== accountId) unavailable()
      const nextPolicy = await policies.refresh()
      signal.throwIfAborted()
      if (mounted.get(agent) !== binding) unavailable()
      binding.rules.update(nextPolicy, settings.current())
      const id = agent.session.header.id
      const directory = agent.ctx.get('workingDirectory')
      const current = directory.get(agent.session)
      if (!accepts(accountId, id, current)) unavailable()
      const home = homeOf(accountId)
      const day = today()
      if (current === pathFor(home, id, day)) return
      if (agent.status === 'running') unavailable()
      const next = await prepareDirectory(ctx, accountId, id, home, day, signal)
      if (await directory.set(agent, next, signal) !== next) unavailable()
    },
  })
}

export async function apply(ctx, config = {}) {
  const owners = ctx.get('platform.sessionOwnership.v1')
  const homes = ctx.get('platform.workspaceOwnership.v1')
  if (owners?.version !== 1 || typeof owners.isOrdinarySession !== 'function'
    || homes?.version !== 1 || typeof homes.ensureAccountHome !== 'function') return
  const policies = policyStore(ctx.logger)
  await policies.init()
  const settings = await promptSettings()
  ctx.effect(() => ctx.provide(key, policy(ctx, policies, settings)))
  // Only expose account-scoped eligibility and ids. The native session APIs
  // already carry the authorized titles, history, attachments and drafts.
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path: '/plugins/ui-chat/v1', auth: 'required',
    handler(req, res, peer) {
      res.setHeader('Cache-Control', 'private, no-store')
      const identify = () => ctx.get('userAuth')?.identityOf(peer)
      const identity = identify()
      const id = identity?.user?.id
      if (!id || peer?.principal?.kind !== 'dshAccount' || peer.principal.accountId !== id
        || !identity.authorization.capabilities.includes('system.self.access')) return res.writeHead(403).end()
      if (req.url === '/plugins/ui-chat/v1/prompts') {
        return settings.handle(req, res, () => {
          const latest = identify()
          return latest?.user.id === id && mayManagePrompts(latest)
        })
      }
      if (req.method !== 'GET' || req.url !== '/plugins/ui-chat/v1/state') return res.writeHead(404).end()
      if (!owners.accountScopedCreates || !homes.accountScopedWrites) return res.writeHead(503).end()
      const sessionIds = owners.sessionIds(id).filter(sid => owners.isOrdinarySession(id, sid))
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({
        autoOpen: config.autoOpen !== false, sessionIds,
        managePrompts: mayManagePrompts(identity),
        accountKey: createHash('sha256').update('ordinary/v1/' + id).digest('hex'),
      }))
    },
  }))
}
