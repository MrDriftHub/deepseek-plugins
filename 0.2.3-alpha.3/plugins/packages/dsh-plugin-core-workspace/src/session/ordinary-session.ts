/** Optional Host contract. The account runtime never loads another bundle's modules. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'

export const ordinaryChatKey = 'platform.ordinaryChat'

export interface OrdinaryChat {
  prepare(accountId: string, sessionId: string, signal: AbortSignal): Promise<string>
  restore(accountId: string, sessionId: string, cwd: string, signal: AbortSignal): Promise<void>
  accepts(accountId: string, sessionId: string, cwd: string): boolean
  bind(agentCtx: Context, agent: Agent, accountId: string): void
  beforeInput(agent: Agent, accountId: string, signal: AbortSignal): Promise<void>
}

export function ordinaryService(ctx: Context): OrdinaryChat | undefined {
  const service = ctx.get(ordinaryChatKey) as OrdinaryChat | undefined
  if (typeof service?.prepare === 'function' && typeof service.restore === 'function'
    && typeof service.accepts === 'function' && typeof service.bind === 'function'
    && typeof service.beforeInput === 'function') return service
}
