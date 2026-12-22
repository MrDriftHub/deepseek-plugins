import { posix } from 'node:path'

/** Private session attachments are reachable only through the attachment capability. */
export const attachmentInputDirectory = '.session'

export function isAttachmentInputPath(path: string): boolean {
  return ('/' + path.replace(/^\//u, '') + '/').includes('/' + attachmentInputDirectory + '/')
}

export function isPathInside(parent: string, child: string): boolean {
  const relative = posix.relative(parent, child)
  return relative !== '..' && !relative.startsWith('../') && !posix.isAbsolute(relative)
}
