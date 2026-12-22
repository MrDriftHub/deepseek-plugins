import type { Context } from '@deepseek-ai/cordis'
import type { PostgresDatabase } from '../database/index.js'
import type { SkillsPersistenceV1 } from '../contracts/skills.js'
import { SqlSkillMarket } from './repository.js'

export const name = 'skills-persistence-postgres'
export const inject = ['postgresPersistence']

export function createSkillsPersistence(database: PostgresDatabase): SkillsPersistenceV1 {
  return {
    version: 1,
    async open(bindings) {
      const repo = await SqlSkillMarket.open(database, bindings)
      // Only bound public operations cross the service boundary.
      return {
        list: repo.list.bind(repo),
        publish: repo.publish.bind(repo),
        removePublication: repo.removePublication.bind(repo),
        readArchive: repo.readArchive.bind(repo),
        readPublishedArchive: repo.readPublishedArchive.bind(repo),
        readIcon: repo.readIcon.bind(repo),
        verifyInstallationTarget: repo.verifyInstallationTarget.bind(repo),
        reserveInstallation: repo.reserveInstallation.bind(repo),
        completeInstallation: repo.completeInstallation.bind(repo),
        installations: repo.installations.bind(repo),
        installation: repo.installation.bind(repo),
        listPersonal: repo.listPersonal.bind(repo),
        setInstallationEnabled: repo.setInstallationEnabled.bind(repo),
        removeInstallation: repo.removeInstallation.bind(repo),
        observeUsage: repo.observeUsage.bind(repo),
        close: repo.close.bind(repo),
      }
    },
  }
}

export function apply(ctx: Context) {
  ctx.provide('persistence.skills', createSkillsPersistence(ctx.postgresPersistence))
}
