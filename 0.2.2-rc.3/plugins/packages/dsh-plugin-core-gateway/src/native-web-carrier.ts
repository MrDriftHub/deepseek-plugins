import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'

export const webCarrierKey = 'authNativeWebCarrier'

declare module '@deepseek-ai/cordis' {
  interface Context { readonly authNativeWebCarrier: symbol }
}

export const name = 'dsh-account-web-carrier'
export const inject = ['webServer']

/** Share the official listener's service realm without exposing it to route consumers. */
export function apply(ctx: Context): void {
  const scope = ctx[Context.isolate].webServer
  if (scope === undefined) throw new Error('Mount the account Web carrier in an isolated official WebServer scope')
  ctx.effect(() => ctx.provide(webCarrierKey, scope))
}
