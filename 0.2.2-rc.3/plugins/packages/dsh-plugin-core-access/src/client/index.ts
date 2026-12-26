import type { Context } from '@deepseek-ai/cordis'
import { createState, type Authorization } from './state/permissions'
import { execute } from './services/management'

export const inject = ['authorizationState']
export function apply(ctx: Context) {
  const auth = ctx.get('authorizationState') as Authorization
  const state = createState(auth)
  ctx.provide('access.state', state.service)
  ctx.provide('access.management', Object.freeze({ execute, subscribe: state.subscribeManagement }))
  ctx.effect(state.start, 'access: current grants')
}
