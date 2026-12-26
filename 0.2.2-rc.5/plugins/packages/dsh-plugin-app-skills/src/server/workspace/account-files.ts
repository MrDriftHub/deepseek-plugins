import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-fs'
import { MarketError } from '../../contracts/market.js'
import { decodeInstruction } from '../packages/skill-document.js'
import { receiptDirectory, relativeTo } from './skill-paths.js'
import type { InstallationRecord } from '../../contracts/persistence.js'

interface WorkspaceOwnership {
  workspace(accountId: string, projectId?: string): { readonly path: string } | undefined
  accountAtWorkspace(path: string): string | undefined
  accountHome(accountId: string): string | undefined
}

interface AccountFiles {
  withFiles<T>(accountId: string, signal: AbortSignal | undefined, work: (scope: {
    readonly home: string
    readonly signal: AbortSignal
    readonly fs: Pick<Context['fs'], 'lstat' | 'resolve' | 'processPath' | 'readBytes'>
  }) => Promise<T>): Promise<T>
}

export function ownership(ctx: Context): WorkspaceOwnership | undefined {
  const value = ctx.get('platform.workspaceOwnership') as WorkspaceOwnership | undefined
  if (typeof value?.workspace === 'function' && typeof value.accountAtWorkspace === 'function'
    && typeof value.accountHome === 'function') return value
}

export function accountFiles(ctx: Context): AccountFiles | undefined {
  const files = ctx.get('platform.accountFiles') as AccountFiles | undefined
  if (typeof files?.withFiles === 'function') return files
}

export async function readInstalledSkill(ctx: Context, accountId: string, receipt: InstallationRecord, signal?: AbortSignal, cwd?: string) {
  if (receipt.userId !== accountId) throw new MarketError('NOT_FOUND', 404)
  const files = accountFiles(ctx)
  if (!files) throw new MarketError('WORKSPACE_NOT_READY', 503)
  return files.withFiles(accountId, signal, async ({ fs, home, signal: active }) => {
    if (receipt.scope === 'project' && (!cwd || receipt.workspaceId === undefined
      || ownership(ctx)?.workspace(accountId, receipt.workspaceId)?.path !== cwd
      || relativeTo(home, cwd) !== receipt.directory)) throw new MarketError('NOT_FOUND', 404)
    const directory = receiptDirectory(home, receipt)
    const expected = posix.join(directory, 'SKILL.md')
    if ((await fs.lstat(expected, undefined, active))?.type !== 'file') throw new MarketError('NOT_FOUND', 404)
    const target = await fs.resolve(expected, { signal: active })
    if (fs.processPath(target) !== expected) throw new MarketError('NOT_FOUND', 404)
    const markdown = decodeInstruction(await fs.readBytes(target, active, 256 * 1024))
    active.throwIfAborted()
    return { markdown, directory, expected }
  })
}
