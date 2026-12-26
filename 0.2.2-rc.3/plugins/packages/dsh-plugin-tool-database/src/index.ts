import type { Context } from '@deepseek-ai/cordis'
import { databasePrompt } from './shared/prompt.js'
import type { DatabaseToolPersistenceV1 } from './contracts/persistence.js'
import { openPromptSettings } from './server/settings/prompt-store.js'
import { openConnections } from './server/settings/connections.js'
import { databasePermissions, type Registry } from './shared/permissions.js'
import { dbRoute, type DatabaseAuthorization } from './server/http/routes.js'
import { Config } from './server/config.js'
import { registerTools } from './server/tools/register.js'

export { Config }
export type { ConnectionConfig } from './contracts/connection.js'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'access/changed'(): void
  }
}

export const name = 'tool_databases'
export const inject = ['tools', 'webServer', 'systemPrompt', 'persistence.databaseTool']

export async function apply(ctx: Context, config: Config): Promise<void> {
  if (!Number.isInteger(config.maxRows) || !Number.isInteger(config.queryTimeoutMs)) throw new Error('maxRows 和 queryTimeoutMs 必须为整数')
  if (!Number.isInteger(config.maxOutputBytes) || config.maxOutputBytes < 1024) throw new Error('maxOutputBytes 必须为不小于 1024 的整数')
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort(), 'dsh-db: cancel active queries')
  const persistence = ctx.get('persistence.databaseTool') as DatabaseToolPersistenceV1
  if (persistence?.version !== 1) throw new Error('Database tool storage unavailable')
  const store = await openConnections(persistence.connections)
  lifetime.signal.throwIfAborted()
  const prompts = await openPromptSettings(persistence.prompts, {
    glossary: config.promptGlossary,
    rules: config.promptRules,
  }, new URL('../defaults/database-guide.md', import.meta.url))
  lifetime.signal.throwIfAborted()
  ctx.effect(() => () => prompts.settled(), 'dsh-db: finish pending prompt saves')
  ctx.effect(() => () => store.settled(), 'dsh-db: finish pending saves')
  ctx.inject(['access.permissions'], active => {
    const registry = active.get('access.permissions') as Registry
    active.effect(() => registry.register(databasePermissions), 'dsh-db: permissions')
  })
  function audit(event: object) {
    return (ctx.get('monitoring.events') as { record(event: object): void | Promise<void> } | undefined)?.record(event)
  }
  ctx.effect(() => ctx.webServer.register(dbRoute({
    getAccess: () => ctx.get('access.authorize') as DatabaseAuthorization | undefined,
    onAccessChanged: listener => ctx.on('access/changed', listener),
    get connections() { return store.connections },
    queryTimeoutMs: config.queryTimeoutMs, maxRows: config.maxRows, allowWrite: config.allowWrite,
    allowDangerousWrite: config.allowDangerousWrite, maxOutputBytes: config.maxOutputBytes,
    signal: lifetime.signal, change: store.change,
    prompt: prompts,
    audit,
  })), 'dsh-db: routes')

  function toolAccess(sessionId: string | undefined) {
    const ownership = ctx.get('platform.sessionOwnership') as {
      accountOfSession(id: string): string | undefined
      accountOfToolSession?(id: string): string | undefined
    } | undefined
    const owner = sessionId && (ownership?.accountOfSession(sessionId) ?? ownership?.accountOfToolSession?.(sessionId))
    const auth = ctx.get('userAuth') as { authorizeUser(id: string, capability: string): {user: {id: string}} | undefined } | undefined
    return { owner, allowed: !!owner && auth?.authorizeUser(owner, 'system.self.access')?.user.id === owner }
  }
  ctx.on('system-prompt/assemble', (assembly, context, next) => {
    const section = assembly.sections.find(item => item.name === 'dsh-db:connections')
    if (section && !toolAccess(context.agent?.session.id).allowed) section.text = ''
    return next()
  })
  ctx.systemPrompt.section({
    name: 'dsh-db:connections',
    order: 115,
    text: () => databasePrompt(store.connections, prompts.settings),
  })

  registerTools(ctx, { config, store, toolAccess, audit, shutdown: lifetime.signal })
}
