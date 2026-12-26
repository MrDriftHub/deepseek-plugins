import { posix } from 'node:path'

/** Only an authorized session can resolve a file inside this private directory. */
export const attachmentInputDirectory = '.session'

export function isAttachmentInputPath(path: string): boolean {
  return ('/' + path.replace(/^\//u, '') + '/').includes('/' + attachmentInputDirectory + '/')
}

export function isPathInside(parent: string, child: string): boolean {
  const relative = posix.relative(parent, child)
  return relative !== '..' && !relative.startsWith('../') && !posix.isAbsolute(relative)
}

/** Other temporary files under the account home are not chat data. */
export function isChatSessionPath(home: string, path: string): boolean {
  return /^\.tmp\/\d{4}-\d{2}-\d{2}\/session-[a-f0-9-]{36}(?:\/|$)/u.test(posix.relative(home, path))
}
