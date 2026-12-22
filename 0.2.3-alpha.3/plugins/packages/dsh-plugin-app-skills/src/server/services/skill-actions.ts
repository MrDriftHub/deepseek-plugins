import { receipt as describe, type SkillAudit } from '../audit.js'
import type { Context } from '@deepseek-ai/cordis'
import { MarketError } from '../../contracts/market.js'
import type { InstallationRecord, MarketRepository } from '../../contracts/persistence.js'
import type { MarketSession } from '../access/authorize-request.js'
import { unpackInstallArchive } from '../packages/release.js'
import { contentDigest } from '../packages/skill-document.js'
import type { MarketStorage } from '../storage/repository.js'
import { accountFiles, ownership, readInstalledSkill } from '../workspace/account-files.js'
import { receiptDirectory } from '../workspace/skill-paths.js'
import { hasSkillWriter, withSkillWriter, type SkillWriter } from '../workspace/ssh-skill-writer.js'

export function hasInstallationTargets(ctx: Context, accountId: string): boolean {
  return hasSkillWriter(ctx) && accountFiles(ctx) !== undefined && ownership(ctx)?.workspace(accountId) !== undefined
}

async function ownedInstallation(store: MarketRepository, accountId: string, id: string): Promise<InstallationRecord> {
  const receipt = await store.installation(accountId, id)
  if (receipt?.scope !== 'personal') throw new MarketError('NOT_FOUND', 404)
  return receipt
}

export function createSkillActions(ctx: Context, storage: MarketStorage, invalidateSkills: () => void) {
  const writes = new Map<string, Promise<void>>()
  // Installs hold the publication while writing the account copy and its receipt.
  // Account-only changes never acquire a publication lock.
  async function writeOnce(target: readonly string[], run: () => Promise<void>): Promise<void> {
    const key = JSON.stringify(target)
    const previous = writes.get(key) ?? Promise.resolve()
    const task = previous.catch(() => {}).then(run)
    writes.set(key, task)
    try { await task } finally { if (writes.get(key) === task) writes.delete(key) }
  }

  function withMutation<T>(session: MarketSession, run: (writer: SkillWriter, check: () => Promise<void>) => Promise<T>) {
    return session.withAuthorization((signal, check) => withSkillWriter(ctx, session.accountId, signal, async writer => {
      await check()
      return run(writer, check)
    }))
  }

  async function removePublication(session: MarketSession, id: string) {
    const store = await storage.store()
    await writeOnce(['publication', id], () => store.removePublication(id, session.publicationActor))
  }

  async function previewPersonal({ accountId, withAuthorization }: MarketSession, id: string) {
    const store = await storage.store()
    const receipt = await ownedInstallation(store, accountId, id)
    return withAuthorization(async (signal, check) => {
      const { markdown: document } = await readInstalledSkill(ctx, accountId, receipt, signal)
      await check()
      const current = await ownedInstallation(store, accountId, id)
      if (current.enabled !== receipt.enabled || current.installedAt !== receipt.installedAt) throw new MarketError('NOT_FOUND', 404)
      return document
    })
  }

  async function changePersonal(session: MarketSession, id: string, action: 'enable' | 'disable' | 'uninstall', audit?: SkillAudit) {
    const { accountId } = session
    const store = await storage.store()
    const receipt = await ownedInstallation(store, accountId, id)
    await writeOnce(['account', accountId, receipt.name], async () => {
      const current = await ownedInstallation(store, accountId, id)
      if (audit) { audit.targetName = current.name; audit.beforeData = describe(current) }
      const archive = await store.readArchive(current.skillId)
      if (!archive) throw new MarketError('NOT_FOUND', 404)
      const { files } = unpackInstallArchive(archive)
      await withMutation(session, async (writer, check) => {
        try {
          receiptDirectory(writer.home, current)
          await writer.change(action, current.name, files)
          await check()
          if (action === 'uninstall') {
            await store.removeInstallation(accountId, id)
            if (audit) audit.afterData = { id, status:'removed' }
          } else {
            const updated = await store.setInstallationEnabled(accountId, id, action === 'enable')
            if (audit) audit.afterData = describe(updated)
          }
        } finally {
          // Failed operations can leave the filesystem changed before the receipt commits.
          // Discard provider caches so reads verify both the receipt and the actual copy.
          invalidateSkills()
        }
      })
    })
  }

  async function install(session: MarketSession, id: string, audit?: SkillAudit) {
    const { accountId } = session
    const store = await storage.store()
    await writeOnce(['publication', id], async () => {
      const archive = await store.readPublishedArchive(id)
      if (!archive) throw new MarketError('NOT_FOUND', 404)
      const { skill, files } = unpackInstallArchive(archive)
      await writeOnce(['account', accountId, skill.name], () => withMutation(session, async (writer, check) => {
        const input = {
          userId: accountId, scope: 'personal' as const, skillId: id, name: skill.name,
          description: skill.description, invocation: skill.invocation, contentDigest: contentDigest(skill.content),
          files: files.map(file => ({ path: file.path, size: file.bytes.byteLength })),
          ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
        }
        await store.verifyInstallationTarget(input)
        const current = (await store.installations(accountId)).find(row => row.scope === 'personal' && row.skillId === id)
        await check()
        if (audit) {
          audit.targetName = skill.name
          audit.beforeData = current ? describe(current) : { installed:false }
        }
        if (current?.enabled === false) {
          if (audit) audit.afterData = audit.beforeData
          return
        }
        await writer.install(skill.name, files)
        await check()
        const { installation } = await store.reserveInstallation(input)
        await check()
        const completed = await store.completeInstallation(installation.id)
        if (audit) audit.afterData = describe(completed)
        invalidateSkills()
      }))
    })
  }

  return { removePublication, previewPersonal, changePersonal, install }
}

export type SkillActions = ReturnType<typeof createSkillActions>
