import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { relative, sep, posix } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { OfficeFileResult } from '@deepseek-ai/dsh-office-kit'
import { requireByteWriter } from '../execution/byte-writer.js'
import type { ExecutionScope } from '../execution/workspace-execution.js'
import { isAttachmentInputPath, isPathInside } from '../workspace/workspace-path-policy.js'

// One grant per official tool invocation. An arbitrary host path, including a
// sibling result in the same OfficeKit store, must never become an SSH path.
interface Delivery {
  readonly agent: Agent
  readonly owner: Agent
  readonly scope: ExecutionScope
  readonly signal: AbortSignal
  readonly operation: string
  readonly root: string
  readonly directory: string
  readonly check: () => void
  output?: { host: string; remote: string }
  closed: boolean
}

const current = new AsyncLocalStorage<Delivery>()
const outputId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u

export async function withOfficeOutput<T>(
  agent: Agent, owner: Agent, scope: ExecutionScope, operation: string, signal: AbortSignal,
  checkBinding: () => void, next: () => Promise<T>,
): Promise<T> {
  const ctx = agent.ctx
  const directory = ctx.get('officeKit')?.outputDirectory
  const root = ctx.get('workingDirectory')?.get(agent.session)
  if (!directory || !root || !posix.isAbsolute(root) || posix.normalize(root) !== root
    || !isPathInside(scope.home, root) || isAttachmentInputPath(root)) {
    throw new Error('Office output requires an authorized workspace')
  }
  const check = () => {
    if (grant.closed) throw new Error('Office output scope is closed')
    checkBinding()
    signal.throwIfAborted()
    scope.connectionSignal?.throwIfAborted()
    const policy = ctx.get('sandboxPolicy')?.resolve({ session: agent.session })
    if (!policy || policy.mode === 'read-only' || policy.workspaceRoot !== root || ctx.get('workingDirectory')?.get(agent.session) !== root) {
      throw new Error('Office output requires the original writable workspace')
    }
  }
  const grant: Delivery = { agent, owner, scope, signal, operation, root, directory, check, closed: false }
  check()
  try { return await current.run(grant, next) }
  finally { grant.closed = true }
}

export function officeOutputPath(host: string): string | undefined {
  const grant = current.getStore()
  if (!grant || grant.closed) return
  grant.check()
  if (host === grant.directory) return grant.root
  if (host === grant.output?.host) return grant.output.remote
}

export async function deliverOfficeOutput(
  operation: 'convert' | 'recalculate', owner: string, format: string, run: () => Promise<OfficeFileResult>,
): Promise<OfficeFileResult> {
  const grant = current.getStore()
  // OfficeKit also serves non-tool consumers. Only Office tools need a remote copy.
  if (!grant) return run()
  if (grant.closed || grant.operation !== 'office_' + operation || grant.owner.session.id !== owner
    || !/^(pdf|docx|odt|txt|xlsx|ods|csv|pptx|odp)$/.test(format)) throw new Error('Invalid Office output scope')
  grant.check()
  const result = await run()
  grant.check()
  const { agent, root, directory, signal } = grant
  // OfficeKit stores each result under session-<owner digest>/<uuid>/<filename>.
  // Never accept another session's file, even if it belongs to the same kit.
  const parts = relative(directory, result.path).split(sep)
  const session = 'session-' + createHash('sha256').update(owner).digest('hex').slice(0, 24)
  if (parts.length !== 3 || parts[0] !== session || !outputId.test(parts[1]) || !parts[2]?.endsWith('.' + format)
    || await realpath(result.path) !== result.path) throw new Error('Invalid OfficeKit output path')
  const handle = await open(result.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  let bytes: Buffer
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size !== result.bytes) throw new Error('Invalid OfficeKit output size')
    bytes = await handle.readFile({ signal })
    if (bytes.length !== result.bytes) throw new Error('Incomplete OfficeKit output')
  } finally { await handle.close() }
  grant.check()
  const remote = posix.join(root, '.dsh-office-' + randomUUID() + '.' + format)
  const fs = agent.ctx.get('fs')
  if (!fs) throw new Error('Office output requires the account filesystem')
  requireByteWriter(fs)
  const target = await fs.resolve(remote, { signal })
  if (fs.processPath(target) !== remote) throw new Error('Invalid Office destination')
  grant.check()
  const written = await fs.writeBytes(target, bytes, { kind: 'createIfAbsent' }, signal,
    { mode: 'workspace-write', workspaceRoot: root })
  retain(grant, remote, written.version)
  grant.check()
  grant.output = { host: result.path, remote }
  return result
}

// Like the host output store, retain the temporary file for the root conversation.
// Removal is conditional on the exact published version, never on a filename alone.
function retain({ owner, scope }: Delivery, remote: string, version: string) {
  const release = async () => {
    if (scope.connectionSignal?.aborted) return
    const processes = scope.context.get('subprocess')
    if (!processes) throw new Error('Office cleanup requires the original SSH connection')
    const result = await processes.spawn({
      argv: scope.operations.releaseOffice(scope.home, remote, version), cwd: '/',
      stdio: { stdin: 'ignore', stdout: { maxBytes: 512 }, stderr: { maxBytes: 512 } }, graceMs: 1000,
      signal: AbortSignal.timeout(5000),
    }).done
    if (result.exitCode !== 0) throw new Error('Failed to release temporary Office output')
  }
  const dispose = owner.ctx.effect(() => {
    const timer = setTimeout(() => dispose(), 24 * 60 * 60 * 1000)
    timer.unref()
    return async () => {
      clearTimeout(timer)
      try { await release() }
      catch (error) { owner.ctx.logger.warn('Office output cleanup failed', error) }
    }
  }, 'temporary SSH Office output')
}
