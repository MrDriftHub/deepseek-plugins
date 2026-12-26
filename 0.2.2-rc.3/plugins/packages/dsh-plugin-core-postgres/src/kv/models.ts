import type { Context } from '@deepseek-ai/cordis'
import type { ModelsPersistenceV1 } from '../contracts/models.js'
import { scoped } from './scoped.js'
export { inject } from './scoped.js'

export const name = 'models-persistence-postgres'
export function apply(ctx: Context) {
  ctx.provide('persistence.models', scoped(ctx, 'dsh_global_models') satisfies ModelsPersistenceV1)
}
