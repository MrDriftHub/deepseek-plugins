import type { Context } from '@deepseek-ai/cordis'
import { registerPermissions } from './server/access/permissions.js'
import { createHostState } from './server/access/host-state.js'
import { mountMarketRoutes } from './server/http/routes.js'
import { mountCentralSkills } from './server/registry/skill-provider.js'
import { createSkillActions, hasInstallationTargets } from './server/services/skill-actions.js'
import { createMarketStorage } from './server/storage/repository.js'

export type { MarketStorage } from './server/storage/repository.js'
export const name = 'skill-marketplace'
export const inject = ['persistence.skills']

export function apply(ctx: Context): void {
  const storage = createMarketStorage(ctx)
  registerPermissions(ctx)
  const host = createHostState(ctx, accountId => hasInstallationTargets(ctx, accountId))
  const invalidateSkills = mountCentralSkills(ctx, storage, host)
  const actions = createSkillActions(ctx, storage, invalidateSkills)
  mountMarketRoutes(ctx, host, storage, actions)
}
