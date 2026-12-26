import type { Context } from '@deepseek-ai/cordis'
import type { WorkspacePersistenceV1 } from '../contracts/workspace.js'
import { scoped } from './scoped.js'
export { inject } from './scoped.js'

export const name = 'workspace-persistence-postgres'
export function apply(ctx: Context) {
  ctx.provide('persistence.workspace', scoped(ctx, 'dsh_central_session_ownership', 'dsh_central_account_archives', 'dsh_central_workspaces') satisfies WorkspacePersistenceV1)
}
