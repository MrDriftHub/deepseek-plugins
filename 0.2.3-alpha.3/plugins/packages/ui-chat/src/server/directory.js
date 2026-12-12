import { posix } from 'node:path'

const sessionName = /^session-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u
const fail = () => { throw new Error('Ordinary chat directory unavailable') }
export const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)

export function pathFor(home, id, day) {
  if (typeof home !== 'string' || !home.startsWith('/') || home.endsWith('/') || home !== posix.normalize(home)
    || /[\\\p{Cc}]/u.test(home) || typeof id !== 'string' || !sessionName.test(id)
    || !/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day))
    || new Date(day).toISOString().slice(0, 10) !== day) fail()
  return home + '/.tmp/' + day + '/' + id
}

// Runs in the SSH identity, never on the Web server. Descend only through
// pinned, owned directories. Do not take over an existing shared .tmp.
async function makeDirectory(require) {
  const { promises: fs, constants } = require('node:fs')
  const [home, day, id] = process.argv.slice(1)
  if (process.platform !== 'linux' || process.cwd() !== home) throw Error()
  let path = home
  const handles = []
  try {
    for (const part of ['', '.tmp', day, id]) {
      const entry = part ? '/proc/self/fd/' + handles.at(-1).fd + '/' + part : home
      if (part) {
        path += '/' + part
        try { await fs.mkdir(entry, { mode: 0o700 }) }
        catch (e) { if (e.code !== 'EEXIST') throw e }
      }
      const dir = await fs.open(entry, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
      handles.push(dir)
      const stat = await dir.stat()
      if (stat.uid !== process.getuid() || (stat.mode & 0o022) || (part === id && (stat.mode & 0o077))
        || await fs.readlink('/proc/self/fd/' + dir.fd) !== path) throw Error()
    }
  } finally { await Promise.all(handles.map(dir => dir.close())) }
}

const helper = '(' + makeDirectory.toString() + ')(require).catch(() => { process.exitCode = 1 })'

export async function prepareDirectory(ctx, accountId, id, home, day, signal) {
  const cwd = pathFor(home, id, day)
  const abort = AbortSignal.any([signal, AbortSignal.timeout(60000)])
  abort.throwIfAborted()
  const scope = await ctx.get('platform.workspaceExecution.v1').openScope(accountId, abort)
  try {
    if (scope.home !== home) fail()
    const active = scope.connectionSignal ? AbortSignal.any([scope.connectionSignal, abort]) : abort
    const runner = scope.context.get('subprocess')
    const node = await runner.resolveExecutable(process.env.DSH_EXECUTION_NODE || 'node', undefined, active)
    const task = runner.spawn({
      argv: [node, '--input-type=commonjs', '-e', helper, '--', home, day, id],
      cwd: home, signal: active, graceMs: 1000, env: { NODE_OPTIONS: '', NODE_PATH: '' },
      stdio: { stdin: 'ignore', stdout: { maxBytes: 1024 }, stderr: { maxBytes: 1024 } },
    })
    if ((await task.done).exitCode !== 0) fail()
    active.throwIfAborted()
    return cwd
  } finally { await scope.dispose() }
}
