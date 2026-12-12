/** Optional Host contract. The account runtime never loads another bundle's modules. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'

export const ordinaryChatKey = 'platform.ordinaryChat.v1'

export interface OrdinaryChatV1 {
  readonly version: 1
  prepare(accountId: string, sessionId: string, signal: AbortSignal): Promise<string>
  restore(accountId: string, sessionId: string, cwd: string, signal: AbortSignal): Promise<void>
  accepts(accountId: string, sessionId: string, cwd: string): boolean
  bind(agentCtx: Context, agent: Agent, accountId: string): void
  beforeInput(agent: Agent, accountId: string, signal: AbortSignal): Promise<void>
}

export function ordinaryService(ctx: Context): OrdinaryChatV1 | undefined {
  const service = ctx.get(ordinaryChatKey) as OrdinaryChatV1 | undefined
  if (service?.version === 1 && typeof service.prepare === 'function' && typeof service.restore === 'function'
    && typeof service.accepts === 'function' && typeof service.bind === 'function'
    && typeof service.beforeInput === 'function') return service
}
