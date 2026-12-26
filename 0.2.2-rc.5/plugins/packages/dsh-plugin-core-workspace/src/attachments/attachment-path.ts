import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { attachmentInputDirectory } from '../workspace/workspace-path-policy.js'

const beijing = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export function attachmentDirectory(root: string, sessionId: string, createdAt: number): string {
  return posix.join(root, attachmentInputDirectory, beijing.format(createdAt),
    createHash('sha256').update(sessionId).digest('hex'))
}

export function isAttachmentName(name: string): boolean {
  return /^[a-f0-9]{64}(?:\.[a-z0-9]{1,12})?$/u.test(name)
}

/** Interpret an attachment address only inside its authorized Session root.
 * A path in a tool event identifies the attachment, never a second source of bytes. */
export function resolveAttachmentLink(
  path: string, root: string, sessionId: string, createdAt: number, chatDirectory?: string,
): string | undefined {
  const dir = attachmentDirectory(root, sessionId, createdAt)
  const name = posix.basename(path)
  if (!isAttachmentName(name) || (path !== dir + '/files/' + name && path !== dir + '/images/' + name)) return
  return chatDirectory === undefined ? path : posix.join(chatDirectory, name)
}
