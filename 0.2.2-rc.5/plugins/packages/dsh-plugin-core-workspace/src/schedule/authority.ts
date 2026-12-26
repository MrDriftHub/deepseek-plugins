import type { Context } from '@deepseek-ai/cordis'

// Check the account on every scheduled invocation, including background delivery.
export function canAutomate(ctx: Context, accountId: string): boolean {
  const auth = ctx.get('userAuth') as { authorizeUser(id: string, key: 'system.self.access'): {user: {id: string}} | undefined } | undefined
  return !!accountId && auth?.authorizeUser(accountId, 'system.self.access')?.user.id === accountId
}
