import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { renderSkillContent, type SkillCandidate, type SkillLookupOptions } from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-tools'
import { object } from './contract.js'
import { unpackInstallArchive } from './enterprise-install.js'
import { ACCOUNT_CHANGED_EVENT, type HostState } from './host-state.js'
import type { MarketStorage } from './index.js'
import { contentDigest, decodeInstruction, parseSkillDocument } from './skill-document.js'
import { receiptDirectory, relativeTo, validLinuxPath, workspaceExecutionKey, workspaceOwnershipKey, type WorkspaceExecution, type WorkspaceOwnership } from './ssh-skill-writer.js'
import type { InstallationRecord, MarketRepository } from './store.js'

const provider = 'dsh-skill-marketplace-central'
const sessionOwnershipKey = 'platform.sessionOwnership.v1'
const workspaceChanged = 'platform/workspace-ownership-changed'
interface SessionOwnership { readonly version: 1; accountOfSession(sessionId: string): string | undefined }
interface AccountWorkspaces extends WorkspaceOwnership { accountHome(accountId: string): string | undefined }
interface CandidateLocation { readonly accountId: string; readonly installationId: string }

/** A provider registration belongs to the central registry. Only file reads cross SSH. */
export function mountCentralSkills(ctx: Context, storage: MarketStorage, host: HostState): () => void {
  let catalog: MarketRepository | undefined
  const marketStore = async () => {
    const store = await storage.store()
    catalog = store
    return store
  }
  const workspaces = () => {
    const value = ctx.get(workspaceOwnershipKey) as AccountWorkspaces | undefined
    return value?.version === 1 ? value : undefined
  }
  const accountOfSession = (session: Session) => {
    const ownership = ctx.get(sessionOwnershipKey) as SessionOwnership | undefined
    return ownership?.version === 1 ? ownership.accountOfSession(session.id) : undefined
  }
  const accountAt = (cwd?: string): string | undefined => cwd && validLinuxPath(cwd) ? workspaces()?.accountAtWorkspace(cwd) : undefined

  const resourcePath = (row: InstallationRecord, cwd?: string): string | undefined => {
    const registry = workspaces()
    const home = registry?.accountHome?.(row.userId)
    if (!home || !validLinuxPath(home)) return
    if (row.scope === 'project' && (!cwd || relativeTo(home, cwd) !== row.directory)) return
    return receiptDirectory(home, row)
  }

  const usableIn = (row: InstallationRecord, accountId: string, cwd?: string) =>
    row.enabled && (row.scope === 'personal'
      || (row.workspaceId !== undefined && workspaces()?.workspace(accountId, row.workspaceId)?.path === cwd))

  const currentEntries = async (accountId: string, cwd?: string) => {
    const access = await host.access(accountId)
    if (!access?.canBrowse) return []
    return (await (await marketStore()).installations(accountId)).filter(row => usableIn(row, accountId, cwd))
  }
  let invalidate = () => {}
  ctx.inject(['skills'], scope => scope.skills.registerProvider(control => {
    invalidate = control.invalidate
    return {
      name: provider,
      async list({ cwd }: SkillLookupOptions): Promise<SkillCandidate[]> {
        const accountId = accountAt(cwd)
        if (accountId === undefined) return []
        return (await currentEntries(accountId, cwd)).map(receipt => ({
          name: receipt.name, description: receipt.description, invocation: receipt.invocation,
          ...(receipt.whenToUse === undefined ? {} : { whenToUse: receipt.whenToUse }),
          provider, source: receipt.scope === 'personal' ? 'user-dsh' : 'project-dsh',
          rank: receipt.scope === 'personal' ? 390 : 90,
          locator: { accountId, installationId: receipt.id } satisfies CandidateLocation,
        }))
      },
      async get(candidate, { cwd, signal }) {
        const { accountId, installationId } = candidate.locator as CandidateLocation
        if (accountAt(cwd) !== accountId || !(await host.access(accountId))?.canBrowse) return
        const store = await marketStore()
        const receipt = await store.installation(accountId, installationId)
        if (!receipt || !usableIn(receipt, accountId, cwd)) return
        const execution = ctx.get(workspaceExecutionKey) as WorkspaceExecution | undefined
        if (execution?.version !== 1) return
        const scope = await execution.openScope(accountId, signal)
        try {
          const root = receipt.scope === 'personal' ? scope.home : cwd!
          if (receipt.scope === 'project' && (receipt.workspaceId === undefined
            || workspaces()?.workspace(accountId, receipt.workspaceId)?.path !== root || relativeTo(scope.home, root) !== receipt.directory)) return
          const directory = receiptDirectory(scope.home, receipt)
          const expected = posix.join(directory, 'SKILL.md')
          const fs = scope.context.get('fs')
          if (!fs || (await fs.lstat(expected, undefined, signal))?.type !== 'file') return
          const target = await fs.resolve(expected, { signal })
          if (fs.processPath(target) !== expected) return
          const document = parseSkillDocument(decodeInstruction(await fs.readBytes(target, signal, 256 * 1024)))
          if (document.name !== receipt.name || contentDigest(document.content) !== receipt.contentDigest) return
          if (accountAt(cwd) !== accountId || !(await host.access(accountId))?.canBrowse) return
          const current = await store.installation(accountId, installationId)
          if (!current || !usableIn(current, accountId, cwd) || current.installedAt !== receipt.installedAt) return
          signal?.throwIfAborted()
          return { ...document, invocation: receipt.invocation, provider, source: candidate.source,
            path: expected, resourceBase: { kind: 'directory', path: directory } }
        } catch { signal?.throwIfAborted() }
        finally { await scope.dispose() }
      },
    }
  }))
  // Changed desktop/HTTP scopes invalidate the registry's cached catalogue views.
  ctx.effect(() => {
    const events = ctx as unknown as { on(name: string, listener: () => void): () => void }
    const offAccount = events.on(ACCOUNT_CHANGED_EVENT, () => invalidate())
    const offWorkspace = events.on(workspaceChanged, () => invalidate())
    return () => { offAccount(); offWorkspace() }
  }, 'skill marketplace: invalidate account catalogues')

  async function record(session: Session, type: 'tool' | 'explicit', invocation: string, name: string,
    matches: (row: InstallationRecord, directory: string) => boolean | Promise<boolean>,
  ) {
    const accountId = accountOfSession(session)
    if (!accountId || accountAt(session.header.cwd) !== accountId) return
    const observations = await (catalog ?? await marketStore()).observeUsage(accountId, name)
    if (observations.length === 0 || !(await host.access(accountId))?.canBrowse) return
    for (const observation of observations) {
      const row = observation.installation
      if (!usableIn(row, accountId, session.header.cwd) || !(type === 'tool' ? row.invocation.modelInvocable : row.invocation.userInvocable)) continue
      const directory = resourcePath(row, session.header.cwd)
      if (directory === undefined || !await matches(row, directory)) continue
      await observation.record(JSON.stringify([accountId, session.id, type, invocation]))
      break
    }
  }

  ctx.on('tools/result', (exec, result) => {
    if (exec.name !== 'skill' || !exec.agent || result.isError || !object(result.value)) return
    const { name, provider: usedProvider, content, resourceBase } = result.value
    if (usedProvider !== provider || typeof name !== 'string' || typeof content !== 'string'
      || !object(resourceBase) || resourceBase.kind !== 'directory') return
    const digest = contentDigest(content)
    void record(exec.agent.session, 'tool', exec.callId, name, (row, directory) =>
      directory === resourceBase.path && digest === row.contentDigest).catch(() => {})
  })
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'user/message' || event.surfaceOp !== 'append' || event.data.source.kind !== 'skill-invocation') return
    const message = event.data, name = event.data.source.name
    void record(session, 'explicit', message.id, name, async (row, directory) => {
      const archive = await (await storage.store()).readArchive(row.skillId)
      if (!archive) return false
      const { skill } = unpackInstallArchive(archive)
      // The stock tool omits provider/receipt metadata in the typed message source.
      // Match its rendered injection exactly before assigning durable usage.
      const expected = renderSkillContent({ ...skill, provider, resourceBase: { kind: 'directory', path: directory } })
      return message.content.some(block => block.type === 'text' && block.text === expected)
    }).catch(() => {})
  })
  return () => invalidate()
}
