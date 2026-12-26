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

export async function prepareDirectory(ctx, accountId, id, home, day, signal) {
  const cwd = pathFor(home, id, day)
  const abort = AbortSignal.any([signal, AbortSignal.timeout(60000)])
  abort.throwIfAborted()
  const files = ctx.get('platform.accountFiles')
  if (typeof files?.ensurePrivateDirectory !== 'function') fail()
  const actual = await files.ensurePrivateDirectory(accountId, posix.relative(home, cwd), abort)
  abort.throwIfAborted()
  if (actual !== cwd) fail()
  return cwd
}
