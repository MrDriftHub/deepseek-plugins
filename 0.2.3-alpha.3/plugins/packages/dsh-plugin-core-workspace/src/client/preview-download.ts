import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type {} from '@deepseek-ai/dsh-client-ui-file-actions/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** The session owns the original file. A renderer may only have a PDF or a page of text. */
export function downloadOriginal(ctx: Context, sessionId: SessionId, absolutePath: string, signal: AbortSignal) {
  return ctx.fileActions.save({
    url: absolutePath,
    name: absolutePath.slice(absolutePath.lastIndexOf('/') + 1),
    async read(lifetime) {
      const active = AbortSignal.any([signal, lifetime])
      active.throwIfAborted()
      const result = await ctx.remote.workspaceFiles.readBytes(sessionId, absolutePath, {}, active)
      active.throwIfAborted()
      if (!result.ok) throw result.error
      const { data, offset, eof, bytes } = result.value
      if (offset !== 0 || !eof || data.byteLength !== bytes) throw new Error('Incomplete workspace file')
      return new Blob([data])
    },
  }, 'download')
}
