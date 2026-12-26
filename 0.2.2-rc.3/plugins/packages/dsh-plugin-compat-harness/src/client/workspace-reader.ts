import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import { parseFileAddress, sessionFileAddress } from 'harness-workspace-path'
import type { ReadAsset } from './html-assets.ts'

export type WorkspaceFiles = Context['remote']['workspaceFiles']

/** The official address grammar carries both the owning session and the base file. The Host authorizes each read. */
export function workspaceReader(files: WorkspaceFiles, address: string, observe: (resource: string) => void): ReadAsset {
  const file = parseFileAddress(address)
  if (file?.scope !== 'session') throw new Error('Expected a session file address')
  return async ({ path, base }, signal) => {
    const options = base === 'workspace' ? {} : { baseFile: file.path }
    const response = await files.readBytes(file.sessionId as SessionId, path, options, signal)
    signal.throwIfAborted()
    if (!response.ok) {
      if ('path' in response.error.details && typeof response.error.details.path === 'string') observe(sessionFileAddress(file.sessionId, response.error.details.path))
      throw new Error(response.error.message)
    }
    observe(sessionFileAddress(file.sessionId, response.value.absolutePath))
    return response.value.data
  }
}
