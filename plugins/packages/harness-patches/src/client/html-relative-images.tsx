import { useEffect, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { DocumentPreviewProps } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { previewDocument } from './html-assets.ts'
import { workspaceReader, type WorkspaceFiles } from './workspace-reader.ts'

const id = 'dsh-plugin-harness-patches/html-relative-images'
const slot = 'sidebar.right.tab.document'
const ns = 'harnessPatchHtml'
const en = { title: 'HTML with workspace images', loading: 'Rendering document…', frame: 'HTML document preview', failed: 'This HTML document could not be previewed.' }
const zh = { title: 'HTML（工作区图片）', loading: '正在渲染文档…', frame: 'HTML 文档预览', failed: '无法预览这份 HTML 文档' }
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { harnessPatchHtml: keyof typeof en }
}

interface Injected {
  hooks: { interactivePreview: ObservableSnapshot<boolean> }
  files: WorkspaceFiles
}
type Props = DocumentPreviewProps & PropsLocale<typeof ns> & InjectFace<Injected>
type Frame = { bytes: Uint8Array; address: string; interactive: boolean; url?: string; srcDoc?: string }

function HtmlPreview({ content, resourceAddress, files, useInteractivePreview, useTabInfo, addResource, setResources, t }: Props) {
  const interactive = useInteractivePreview(value => value)
  const { tab } = useTabInfo()
  const bytes = content.kind === 'bytes' ? content.data : undefined
  const [frame, setFrame] = useState<Frame>()
  useEffect(() => {
    if (!bytes) return
    const scope = new AbortController()
    const signal = AbortSignal.any([tab.signal, scope.signal])
    const resources = new Set<string>()
    let url: string | undefined
    void (async () => {
      const next: Frame = { bytes, address: resourceAddress, interactive }
      try {
        const read = workspaceReader(files, resourceAddress, address => {
          resources.add(address)
          addResource(address)
        })
        const html = await previewDocument(bytes, interactive, read, signal)
        signal.throwIfAborted()
        if (interactive) {
          url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
          next.url = url
        } else next.srcDoc = html
      } catch {
        if (signal.aborted) return
      }
      if (signal.aborted) return
      setResources([...resources])
      setFrame(next)
    })()
    return () => {
      scope.abort()
      if (url !== undefined) URL.revokeObjectURL(url)
    }
  }, [bytes, resourceAddress, files, interactive, tab.signal, addResource, setResources])
  if (!bytes) return null
  if (!frame || frame.bytes !== bytes || frame.address !== resourceAddress || frame.interactive !== interactive) return <p role="status">{t('loading')}</p>
  if (frame.url === undefined && frame.srcDoc === undefined) return <p role="alert">{t('failed')}</p>
  return <iframe key={frame.url ?? 'static'} name={`dsh-sidebar-html-${tab.id}`} srcDoc={frame.srcDoc} src={frame.url}
    sandbox={interactive ? 'allow-scripts' : ''} title={t('frame')} data-html-preview
    style={{ display: 'block', width: '100%', height: '100%', minHeight: 240, border: 0, background: 'var(--dsw-alias-bg-base)' }} />
}

export function registerHtmlRelativeImages(ctx: Context): void {
  const t = ctx.locale.bind(ns)
  ctx.effect(() => ctx.locale.register(ns, { en, zh }))
  ctx.effect(() => ctx.slots.inject(slot, () => ctx.slots.register({
    name: slot, key: id, locale: ns,
    inject: (): Injected => ({ hooks: { interactivePreview: ctx.configForms.developerTools.enabled }, files: ctx.remote.workspaceFiles }),
  }, HtmlPreview)))
  ctx.effect(() => ctx.documentPreviews.register({ id, extensions: ['html', 'htm'], priority: 'extension',
    title: () => t('title'), loading: 'bytes-complete', wrap: false }))
}
