import type { Context } from '@deepseek-ai/cordis'
import { en as accountEn, NS as ACCOUNT_NS, zh as accountZh } from './locales/account.ts'
import { createAuthorizationState } from './state/authorization-state.ts'
import { registerAccount } from './slots/account.ts'
export { IDENTITY_CHANGED_EVENT } from './state/events.ts'

export const inject = ['slots', 'locale', 'layout', 'connection', 'shortcuts']

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.provide('authorizationState', createAuthorizationState(() => ctx)), 'user-auth: authorization state')
  ctx.effect(() => ctx.locale.register(ACCOUNT_NS, { en: accountEn, zh: accountZh }), 'user-auth: account dictionaries')
  registerAccount(ctx)
}
