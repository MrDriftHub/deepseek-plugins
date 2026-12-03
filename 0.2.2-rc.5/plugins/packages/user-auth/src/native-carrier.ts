import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'

export const carrierKey = 'authNativeCarrier'

declare module '@deepseek-ai/cordis' {
  interface Context { readonly authNativeCarrier: symbol }
}

export const name = 'dsh-account-carrier'
export const inject = ['connection']

/** Share the public carrier from a scope with no stock HTTP listener. */
export function apply(ctx: Context): void {
  if (ctx.get('webServer') !== undefined) throw new Error('Isolate webServer before mounting the account carrier')
  const scope = ctx[Context.isolate].connection
  if (scope === undefined) {
    throw new Error('Mount the account carrier in the official Connection isolation scope')
  }
  ctx.effect(() => ctx.provide(carrierKey, scope))
}
