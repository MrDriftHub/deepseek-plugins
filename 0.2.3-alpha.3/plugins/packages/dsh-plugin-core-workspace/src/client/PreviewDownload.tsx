import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button, IconDownloadOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { downloadOriginal } from './preview-download.js'

const slot = 'sidebar.right.tab.document.actions'
const style = `
/* Let the header supply the same gap on both sides of the icon. */
[data-textpreview-state] [data-textpreview-path] ~ div[class$="_externalActions"] {
  display: contents;
}
button[data-workspace-download] {
  flex: none;
  width: 28px;
  padding: 0;
  color: var(--dsw-alias-label-secondary);
}
button[data-workspace-download]:is(:hover, :focus-visible) {
  color: var(--dsw-alias-label-primary);
}
`

type Props = PropsRuntime<typeof slot> & PropsLocale<'fileActions'> & {
  download(path: string, signal: AbortSignal): Promise<void>
}

function PreviewDownload({ absolutePath, sessionId, download, t }: Props) {
  const pending = useRef<AbortController>()
  const [busy, setBusy] = useState(false)
  useEffect(() => () => {
    pending.current?.abort()
  }, [sessionId, absolutePath])

  async function onClick() {
    if (pending.current) return
    const request = pending.current = new AbortController()
    setBusy(true)
    try {
      await download(absolutePath, request.signal)
    } finally {
      pending.current = undefined
      setBusy(false)
    }
  }

  const label = t('menu.download')
  return <>
    <style>{style}</style>
    <Tooltip label={label} side="bottom" delayMs={500}>
      <Button size="sm" data-workspace-download="" aria-label={label}
        disabled={busy} aria-busy={busy} onClick={onClick}>
        <IconDownloadOutlineRegular size={15} />
      </Button>
    </Tooltip>
  </>
}

export function registerPreviewDownload(ctx: Context): void {
  const t = ctx.locale.bind('fileActions')
  ctx.slots.inject(slot, () => ctx.slots.register({
    name: slot, id: 'workspace-download', locale: 'fileActions',
    inject: sessionId => ({
      async download(path: string, signal: AbortSignal) {
        try {
          const { status } = await downloadOriginal(ctx, sessionId, path, signal)
          if (signal.aborted || status === 'cancelled') return
          ctx.contextMenus.notify(t(status === 'requested' ? 'menu.downloadStarted' : 'menu.downloaded'), true)
        } catch (error) {
          if (signal.aborted) return
          const tooLarge = error instanceof Object && 'code' in error && error.code === 'workspace-file/too-large'
          ctx.contextMenus.notify(ctx.locale.resolveText(tooLarge
            ? { zh: '文件超过下载大小限制', en: 'File exceeds the download size limit' }
            : { zh: '下载失败', en: 'Download failed' }))
        }
      },
    }),
  }, PreviewDownload))
}
